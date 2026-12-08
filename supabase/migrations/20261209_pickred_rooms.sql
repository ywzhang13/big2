-- 撿紅點（第四款）房間、等人、關房、聊天、戰績計數（老柯 2026-12-09，阿妍程式地圖 ② 第 1、2、3、5、6、7 項）。
-- 只新增或擴充，不改也不刪既有資料；麻將、十三支、大老二的行為一字不變。房卡的部分另一份：20261209_pickred_room_cards.sql（要在這份之後套）。
-- 回滾：20261209_pickred_rooms_rollback.sql（要先把程式退回不含撿紅點的版本）。
--
-- 做的事（整份同一個交易，失敗就全部不生效）：
--   ① 新表 pr_rooms、pr_players：照 th_rooms／th_players（含 updated_at、row_version、user_id），同一個 games_touch_room trigger；
--      開 RLS、不建 policy，收回 PUBLIC／anon／authenticated，只有 service_role 能讀寫
--   ② match_records.game 的限制加上 'pickred'
--   ③ close_room_with_record 多一個 'pickred' 分支（鎖 pr_rooms 那一列、比版本、寫紀錄、刪房）。其他每一行照抄 20261116_thirteen_rooms.sql 的最新定義
--   ④ 聊天 mj_chat_lock_room、mj_chat_append：也認得 pr_rooms（不補的話，任何一則麻將聊天都會把撿紅點房的聊天當成孤兒刪掉）。其他照抄 20261117_thirteen_chat.sql
--   ⑤ my_matches 的 counts 多一個 pickred（照抄 20261120_match_history.sql，只多一欄；pickred 頁籤之後才有畫面，舊畫面不讀這欄）
--   ⑥ pr_lobby_join／pr_lobby_leave／pr_lobby_kick：照抄 20261202_thirteen_lobby_kick.sql 的 th_ 版本，只把 th_ 換成 pr_
-- 牌局狀態（整場 MatchState、這一局 HandState、座位、開局確認）都放在 pr_rooms.game_state（jsonb），格式見 lib/pickred/db.ts。
-- 改寫既有函式的逐行對照：開發/.tmp/pickred-2026-12-09/改寫函式逐行對照.md
begin;

do $$
begin
  if to_regclass('public.match_records') is null or to_regprocedure('public.games_touch_room()') is null then
    raise exception '拒絕套用：找不到 match_records 或 games_touch_room';
  end if;
  if to_regclass('public.th_rooms') is null or to_regprocedure('public.mj_chat_lock_room(text)') is null
     or to_regprocedure('public.my_matches(uuid, text, int, timestamptz, uuid)') is null then
    raise exception '拒絕套用：要先套 20261116_thirteen_rooms、20261117_thirteen_chat、20261120_match_history';
  end if;
  if to_regclass('public.pr_rooms') is not null or to_regclass('public.pr_players') is not null then
    raise exception '拒絕套用：pr_rooms／pr_players 已經存在（這份已經套用過）';
  end if;
end $$;

-- ① 房間與座位（照 th_rooms／th_players）
create table public.pr_rooms (
  id uuid primary key default gen_random_uuid(),
  code char(4) unique not null,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
  host_id text,
  game_state jsonb,                                 -- PickredGameState（lib/pickred/db.ts）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),    -- trigger 自動填：閒置多久
  row_version bigint not null default 0             -- trigger 每次更新 +1：選中之後有沒有人動過
);
create index pr_rooms_status_updated on public.pr_rooms (status, updated_at);

create table public.pr_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.pr_rooms(id) on delete cascade,
  player_id text not null,
  name text not null,
  seat int not null check (seat between 0 and 3),
  user_id uuid,                                     -- 這個座位的 LINE 登入使用者
  created_at timestamptz not null default now(),
  unique (room_id, seat),
  unique (room_id, player_id)
);
create index pr_players_room on public.pr_players (room_id);
create index pr_players_user on public.pr_players (user_id);

create trigger trg_pr_rooms_updated_at before update on public.pr_rooms
  for each row execute function games_touch_room();

alter table public.pr_rooms enable row level security;
alter table public.pr_players enable row level security;
revoke all on table public.pr_rooms, public.pr_players from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.pr_rooms, public.pr_players from anon, authenticated;
    grant select, insert, update, delete on table public.pr_rooms, public.pr_players to service_role;
  end if;
end $$;

-- ② 對局紀錄可以記撿紅點
alter table public.match_records drop constraint match_records_game_check;
alter table public.match_records add constraint match_records_game_check check (game in ('mahjong', 'big2', 'thirteen', 'pickred'));

-- ③ 關房：多一個 pickred 分支（其他照抄 20261116_thirteen_rooms.sql）
create or replace function close_room_with_record(
  p_game text,
  p_room_id uuid,
  p_record jsonb default null,
  p_expected_row_version bigint default null,
  p_expected_version int default null
) returns text
language plpgsql
as $$
declare
  v_row_version bigint;
  v_version int;
  v_match_id uuid;
begin
  if p_game = 'mahjong' then
    select row_version, nullif(game_state->>'stateVersion', '')::int
      into v_row_version, v_version
      from mj_rooms where id = p_room_id
      for update;                              -- 鎖住這間房：同時進來的動作要等這裡做完
  elsif p_game = 'big2' then
    select row_version into v_row_version from big2_rooms where id = p_room_id for update;
  elsif p_game = 'thirteen' then
    select row_version, nullif(game_state->>'stateVersion', '')::int
      into v_row_version, v_version
      from th_rooms where id = p_room_id
      for update;
  elsif p_game = 'pickred' then
    select row_version, nullif(game_state->>'stateVersion', '')::int
      into v_row_version, v_version
      from pr_rooms where id = p_room_id
      for update;
  else
    raise exception 'unknown game %', p_game;
  end if;

  if not found then
    if exists (select 1 from match_records where game = p_game and room_id = p_room_id) then
      return 'already_closed';
    end if;
    return 'not_found';
  end if;

  if (p_expected_row_version is not null and v_row_version is distinct from p_expected_row_version)
     or (p_expected_version is not null and v_version is distinct from p_expected_version) then
    return 'changed';
  end if;

  if p_record is not null then
    insert into match_records (game, room_id, room_code, started_at, end_reason,
                               total_rounds, base_points, fan_points, settings, hands_played)
    values (p_game, p_room_id, p_record->>'room_code', (p_record->>'started_at')::timestamptz,
            p_record->>'end_reason', (p_record->>'total_rounds')::int, (p_record->>'base_points')::int,
            (p_record->>'fan_points')::int, coalesce(p_record->'settings', '{}'::jsonb),
            (p_record->>'hands_played')::int)
    on conflict (game, room_id) do nothing
    returning id into v_match_id;
    if v_match_id is null then
      select id into v_match_id from match_records where game = p_game and room_id = p_room_id;
    end if;
    insert into match_record_players (match_id, seat, player_name, player_id, total_score, user_id)
    select v_match_id, (p->>'seat')::int, p->>'player_name', p->>'player_id', (p->>'total_score')::int,
           nullif(p->>'user_id', '')::uuid      -- 登入房：LINE 登入的使用者；沒登入／大老二＝null
      from jsonb_array_elements(p_record->'players') as p
    on conflict (match_id, seat) do nothing;
  end if;

  if p_game = 'mahjong' then
    delete from mj_rooms where id = p_room_id;     -- mj_players 會 cascade 刪掉
  elsif p_game = 'thirteen' then
    delete from th_rooms where id = p_room_id;     -- th_players 會 cascade 刪掉
  elsif p_game = 'pickred' then
    delete from pr_rooms where id = p_room_id;     -- pr_players 會 cascade 刪掉
  else
    delete from big2_rooms where id = p_room_id;   -- big2_players 會 cascade 刪掉
  end if;
  return 'closed';
end $$;

-- ④ 聊天：也認得撿紅點房間（其他照抄 20261117_thirteen_chat.sql）
create or replace function public.mj_chat_lock_room(p_room text)
returns boolean
language plpgsql
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('mj_chat:' || p_room, 0));
  perform 1 from mj_rooms r where r.id::text = p_room for share;
  if found then
    return true;
  end if;
  perform 1 from th_rooms r where r.id::text = p_room for share;  -- 十三支房間
  if found then
    return true;
  end if;
  perform 1 from pr_rooms r where r.id::text = p_room for share;  -- 撿紅點房間
  return found;
end
$$;
comment on function public.mj_chat_lock_room(text) is 'mj_chat_history:20261113 thirteen:20261117 pickred:20261209';

create or replace function public.mj_chat_append(p_room text, p_msg jsonb, p_keep int, p_now timestamptz default now())
returns boolean
language plpgsql
set search_path = public
as $$
begin
  if not mj_chat_lock_room(p_room) then
    return false; -- 房間已經關了：不寫
  end if;
  insert into mj_chat_messages (room_id, msg, created_at) values (p_room, p_msg, p_now);
  -- 只留這房最近 p_keep 則（已經拿到這房的鎖，不會和同房的另一則交錯）
  delete from mj_chat_messages
  where room_id = p_room
    and seq <= (select seq from mj_chat_messages where room_id = p_room order by seq desc offset p_keep limit 1);
  -- 保底：房間已經不在的聊天（關房時漏刪的）；還開著的房（麻將、十三支或撿紅點）一律不動
  delete from mj_chat_messages m where m.room_id <> p_room
    and not exists (select 1 from mj_rooms r where r.id::text = m.room_id)
    and not exists (select 1 from th_rooms r where r.id::text = m.room_id)
    and not exists (select 1 from pr_rooms r where r.id::text = m.room_id);
  return true;
end
$$;
comment on function public.mj_chat_append(text, jsonb, int, timestamptz) is 'mj_chat_history:20261113 thirteen:20261117 pickred:20261209';

-- ⑤ 我的歷史紀錄：counts 多一個 pickred（其他照抄 20261120_match_history.sql）
create or replace function public.my_matches(
  p_user_id uuid,
  p_game text default null,
  p_limit int default 20,
  p_cursor_ended_at timestamptz default null,
  p_cursor_id uuid default null
) returns jsonb
language sql
stable
set search_path = public
as $$
  with mine_all as (
    select m.id, m.game, m.room_code, m.ended_at, m.end_reason, m.total_rounds, m.hands_played, m.settings, me.total_score
      from match_records m
      join match_record_players me on me.match_id = m.id and me.user_id = p_user_id
  ), mine as (
    select * from mine_all where coalesce(p_game, 'all') = 'all' or game = p_game
  ), page as (
    select * from mine
     where p_cursor_ended_at is null or (ended_at, id) < (p_cursor_ended_at, p_cursor_id)
     order by ended_at desc, id desc
     limit least(greatest(coalesce(p_limit, 20), 1), 51)
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', pg.id, 'game', pg.game, 'roomCode', pg.room_code, 'endedAt', pg.ended_at, 'endReason', pg.end_reason,
               'totalRounds', pg.total_rounds, 'totalHands', (pg.settings->>'totalHands')::int, 'handsPlayed', pg.hands_played,
               'myScore', pg.total_score,
               'players', (select jsonb_agg(jsonb_build_object('seat', p.seat, 'playerName', p.player_name,
                                    'totalScore', p.total_score, 'isMe', p.user_id is not distinct from p_user_id) order by p.seat)
                             from match_record_players p where p.match_id = pg.id))
             order by pg.ended_at desc, pg.id desc)
        from page pg), '[]'::jsonb),
    'counts', (select jsonb_build_object('all', count(*), 'mahjong', count(*) filter (where game = 'mahjong'),
                 'thirteen', count(*) filter (where game = 'thirteen'), 'big2', count(*) filter (where game = 'big2'),
                 'pickred', count(*) filter (where game = 'pickred')) from mine_all),
    'summary', (select jsonb_build_object('matches', count(*),
                 'totalScore', case when coalesce(p_game, 'all') = 'all' then null else coalesce(sum(total_score), 0) end) from mine)
  )
$$;

-- ⑥ 等人階段入座、離開、踢人（照抄 20261202_thirteen_lobby_kick.sql，th_ 換成 pr_）
create function public.pr_lobby_join(p_room_id uuid, p_player_id text, p_name text, p_user_id uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_room pr_rooms%rowtype;
  v_mine pr_players%rowtype;
  v_seat int;
  v_ver int;
begin
  select * into v_room from pr_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'room_not_found');
  end if;
  select * into v_mine from pr_players where room_id = p_room_id and user_id = p_user_id order by created_at limit 1;
  if found then
    -- 共用開房流程（2026-11-19）：還在等人時重新加入，名字換成這次送來的，牌局版本 +1（同桌重抓就看到新名字）；
    -- 已經開打就不換（這一場的名牌、對局紀錄用開打時的名字，新名字下一場才用）
    if v_room.status = 'waiting' and v_mine.name is distinct from p_name then
      update pr_players set name = p_name where id = v_mine.id;
      v_ver := coalesce((v_room.game_state->>'stateVersion')::int, 0) + 1;
      update pr_rooms set game_state = jsonb_set(coalesce(game_state, '{}'::jsonb), '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
      return jsonb_build_object('ok', true, 'rejoined', true, 'renamed', true, 'seat', v_mine.seat, 'player_id', v_mine.player_id, 'state_version', v_ver);
    end if;
    return jsonb_build_object('ok', true, 'rejoined', true, 'seat', v_mine.seat, 'player_id', v_mine.player_id);
  end if;
  if v_room.status <> 'waiting' then
    return jsonb_build_object('error', 'started');
  end if;
  -- 房主踢人（2026-12-02）：被請出的帳號不能再坐進這間房（認回原座位在上面，已經沒有座位所以走到這裡）；開局後照舊回 started，前端改走觀戰
  if coalesce(v_room.game_state->'kickedUserIds', '[]'::jsonb) ? p_user_id::text then
    return jsonb_build_object('error', 'kicked');
  end if;
  if (select count(*) from pr_players where room_id = p_room_id) >= 4 then
    return jsonb_build_object('error', 'full');
  end if;
  if exists (select 1 from pr_players where room_id = p_room_id and player_id = p_player_id) then
    return jsonb_build_object('error', 'player_taken');
  end if;
  -- 房主的座位只有房主帳號能坐（房主離開交接後，換成新房主的座位和帳號）
  if p_player_id = v_room.host_id and (v_room.game_state->>'hostUserId') is distinct from p_user_id::text then
    return jsonb_build_object('error', 'host_reserved');
  end if;
  select min(s) into v_seat from generate_series(0, 3) s
   where not exists (select 1 from pr_players where room_id = p_room_id and seat = s);
  insert into pr_players (room_id, player_id, name, seat, user_id) values (p_room_id, p_player_id, p_name, v_seat, p_user_id);
  v_ver := coalesce((v_room.game_state->>'stateVersion')::int, 0) + 1;
  update pr_rooms set game_state = jsonb_set(coalesce(game_state, '{}'::jsonb), '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
  return jsonb_build_object('ok', true, 'rejoined', false, 'seat', v_seat, 'player_id', p_player_id, 'state_version', v_ver);
end $$;

create function public.pr_lobby_leave(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_room pr_rooms%rowtype;
  v_mine pr_players%rowtype;
  v_next pr_players%rowtype;
  v_host text;
  v_gs jsonb;
  v_ver int;
  v_n int;
  v_sc jsonb;
  v_missing jsonb;
begin
  select * into v_room from pr_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  select * into v_mine from pr_players where room_id = p_room_id and user_id = p_user_id order by created_at limit 1;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  if v_room.status <> 'waiting' then
    return jsonb_build_object('error', 'game_in_progress');
  end if;
  delete from pr_players where id = v_mine.id;
  select * into v_next from pr_players where room_id = p_room_id order by created_at, id limit 1;
  if not found then
    delete from pr_rooms where id = p_room_id;
    return jsonb_build_object('ok', true, 'closed', true, 'host_id', null, 'player_id', v_mine.player_id, 'seat', v_mine.seat);
  end if;
  v_gs := coalesce(v_room.game_state, '{}'::jsonb);
  v_host := v_room.host_id;
  if v_room.host_id is not distinct from v_mine.player_id then
    v_host := v_next.player_id;
    v_gs := jsonb_set(v_gs, '{hostUserId}', coalesce(to_jsonb(v_next.user_id::text), 'null'::jsonb));
  end if;
  -- 開局確認中有人離開：在同一個交易裡作廢（2026-12-03；原本由路由之後另外存一次，那次失敗會留下名單對不上的確認）。格式同 lib/pickred/startConfirm.ts
  v_sc := coalesce(v_gs->'startConfirm', 'null'::jsonb);
  if v_sc <> 'null'::jsonb then
    select coalesce(jsonb_agg(x.id order by x.n), '[]'::jsonb) into v_missing
      from jsonb_array_elements_text(v_sc->'seatIds') with ordinality as x(id, n)
     where not (v_sc->'readyIds' ? x.id);
    v_gs := v_gs || jsonb_build_object('startConfirm', null, 'lastStartConfirm', jsonb_build_object(
      'reason', 'seats_changed', 'missingIds', v_missing, 'at', floor(extract(epoch from clock_timestamp()) * 1000)::bigint));
  end if;
  v_ver := coalesce((v_gs->>'stateVersion')::int, 0) + 1;
  update pr_rooms set host_id = v_host, game_state = jsonb_set(v_gs, '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
  select count(*) into v_n from pr_players where room_id = p_room_id;
  return jsonb_build_object('ok', true, 'closed', false, 'host_id', v_host, 'player_id', v_mine.player_id, 'seat', v_mine.seat,
    'player_count', v_n, 'state_version', v_ver, 'missing_ids', v_missing);
end $$;

create function public.pr_lobby_kick(p_room_id uuid, p_host_user_id uuid, p_target_player_id text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_room pr_rooms%rowtype;
  v_host pr_players%rowtype;
  v_target pr_players%rowtype;
  v_gs jsonb;
  v_ver int;
  v_n int;
begin
  select * into v_room from pr_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  select * into v_host from pr_players where room_id = p_room_id and user_id = p_host_user_id order by created_at limit 1;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  if v_room.status <> 'waiting' then
    return jsonb_build_object('error', 'game_in_progress');
  end if;
  if v_room.host_id is distinct from v_host.player_id then
    return jsonb_build_object('error', 'not_host');
  end if;
  if coalesce(v_room.game_state->'startConfirm', 'null'::jsonb) <> 'null'::jsonb then
    return jsonb_build_object('error', 'start_confirming');
  end if;
  if p_target_player_id = v_host.player_id then
    return jsonb_build_object('error', 'cannot_kick_self');
  end if;
  select * into v_target from pr_players where room_id = p_room_id and player_id = p_target_player_id limit 1;
  if not found then
    return jsonb_build_object('error', 'target_not_in_room');
  end if;
  delete from pr_players where id = v_target.id;
  v_gs := coalesce(v_room.game_state, '{}'::jsonb);
  if v_target.user_id is not null and not (coalesce(v_gs->'kickedUserIds', '[]'::jsonb) ? v_target.user_id::text) then
    v_gs := jsonb_set(v_gs, '{kickedUserIds}', coalesce(v_gs->'kickedUserIds', '[]'::jsonb) || to_jsonb(v_target.user_id::text));
  end if;
  v_ver := coalesce((v_gs->>'stateVersion')::int, 0) + 1;
  update pr_rooms set game_state = jsonb_set(v_gs, '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
  select count(*) into v_n from pr_players where room_id = p_room_id;
  return jsonb_build_object('ok', true, 'host_id', v_room.host_id, 'player_id', v_target.player_id, 'seat', v_target.seat,
    'player_count', v_n, 'state_version', v_ver);
end $$;

comment on function public.pr_lobby_join(uuid, text, text, uuid) is 'pr_lobby:20261209';
comment on function public.pr_lobby_leave(uuid, uuid) is 'pr_lobby:20261209';
comment on function public.pr_lobby_kick(uuid, uuid, text) is 'pr_lobby:20261209';
revoke all on function public.pr_lobby_join(uuid, text, text, uuid), public.pr_lobby_leave(uuid, uuid), public.pr_lobby_kick(uuid, uuid, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.pr_lobby_join(uuid, text, text, uuid), public.pr_lobby_leave(uuid, uuid), public.pr_lobby_kick(uuid, uuid, text) from anon, authenticated;
    grant execute on function public.pr_lobby_join(uuid, text, text, uuid), public.pr_lobby_leave(uuid, uuid), public.pr_lobby_kick(uuid, uuid, text) to service_role;
  end if;
end $$;

commit;
