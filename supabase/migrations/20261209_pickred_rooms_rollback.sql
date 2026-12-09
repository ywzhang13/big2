-- 回滾 20261209_pickred_rooms.sql（老柯 2026-12-09）
-- 順序：先把正式站程式退回不含撿紅點的版本、先跑 20261209_pickred_room_cards_rollback.sql，再跑這份。
-- 為了不默默刪掉資料：還有任何撿紅點房間、或已經寫過撿紅點對局紀錄時，整份拒絕執行（什麼都不改）。
-- 做的事（同一個交易）：close_room_with_record 換回 20261116、mj_chat_lock_room／mj_chat_append 換回 20261117、my_matches 換回 20261120 的原文（由原檔擷取，一字不差）；
-- match_records.game 的限制改回 mahjong、big2、thirteen；刪 pr_lobby_*、pr_players、pr_rooms。
begin;

do $$
begin
  if to_regclass('public.pr_rooms') is not null and exists (select 1 from public.pr_rooms) then
    raise exception '拒絕回滾：還有撿紅點房間（pr_rooms），請先確認沒有進行中的牌局並處理掉這些房間';
  end if;
  if exists (select 1 from public.match_records where game = 'pickred') then
    raise exception '拒絕回滾：已經有撿紅點對局紀錄（match_records.game = pickred），刪掉會遺失玩家戰績';
  end if;
end $$;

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
  else
    delete from big2_rooms where id = p_room_id;   -- big2_players 會 cascade 刪掉
  end if;
  return 'closed';
end $$;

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
  return found;
end
$$;
comment on function public.mj_chat_lock_room(text) is 'mj_chat_history:20261113 thirteen:20261117';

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
  -- 保底：房間已經不在的聊天（關房時漏刪的）；還開著的房（麻將或十三支）一律不動
  delete from mj_chat_messages m where m.room_id <> p_room
    and not exists (select 1 from mj_rooms r where r.id::text = m.room_id)
    and not exists (select 1 from th_rooms r where r.id::text = m.room_id);
  return true;
end
$$;
comment on function public.mj_chat_append(text, jsonb, int, timestamptz) is 'mj_chat_history:20261113 thirteen:20261117';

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
                 'thirteen', count(*) filter (where game = 'thirteen'), 'big2', count(*) filter (where game = 'big2')) from mine_all),
    'summary', (select jsonb_build_object('matches', count(*),
                 'totalScore', case when coalesce(p_game, 'all') = 'all' then null else coalesce(sum(total_score), 0) end) from mine)
  )
$$;

drop function if exists public.pr_lobby_kick(uuid, uuid, text);
drop function if exists public.pr_lobby_leave(uuid, uuid);
drop function if exists public.pr_lobby_join(uuid, text, text, uuid);

alter table public.match_records drop constraint match_records_game_check;
alter table public.match_records add constraint match_records_game_check check (game in ('mahjong', 'big2', 'thirteen'));

drop table public.pr_players;
drop table public.pr_rooms;

commit;
