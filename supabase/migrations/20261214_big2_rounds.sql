-- 大老二 LINE 登入、局數、整場紀錄（決策 135、136、139，老柯 2026-12-14）。
--   ① big2_rooms 加五欄：total_hands（這場共幾局，4／8／16；null＝舊版程式開的房，沒有局數、照舊規則一直打）、hand_no（已經發到第幾局）、
--      history（打完的每一局，格式見 lib/big2/match.ts Big2HandResult）、host_user_id（開房的帳號）、kicked_user_ids（被房主請出的帳號）
--   ② big2_players 加兩欄：user_id（座位的 LINE 帳號）、avatar_url（入座時的 LINE 大頭照）；舊座位都是 null
--   ③ 新函式 big2_seat_join：登入入座。規則同 pr_lobby_join（20261209_pickred_rooms.sql）：同一個帳號認回原座位、房主座位保留、被踢的帳號不能再進來
--   ④ 改寫 big2_lobby_remove（原文 20261202_big2_room_kick.sql）：房主離開時 host_user_id 一起交接、踢人時帳號記進 kicked_user_ids。其他照抄
--   ⑤ 改寫 big2_deal（原文 20261213_big2_deal.sql）：有局數的房每發一次 hand_no +1；已經發滿 total_hands 就不發（回 null）。其他照抄
-- 舊的 big2_lobby_join 留著：新程式不用它，舊程式（切換前、退回後）還要用。
-- 對舊程式的影響：沒有。新欄位都有預設或可為 null，改寫的兩個函式參數和回傳不變，對沒有局數的房行為一樣。可以先套庫、舊程式照跑。
-- 套用順序：20261213_big2_base_score、20261213_big2_deal（正式站已套）→ 這一份 → 20261214_big2_room_cards.sql → 推程式。新程式沒有這一份就開不了房。可以重複套用。
-- 回滾：先退程式 → 20261214_big2_room_cards_rollback.sql → 20261214_big2_rounds_rollback.sql。
begin;

do $$
begin
  if to_regprocedure('public.big2_deal(uuid, bigint, jsonb, jsonb, int, jsonb)') is null
     or to_regprocedure('public.big2_lobby_remove(uuid, text, text, boolean)') is null then
    raise exception '拒絕套用：要先套 20261202_big2_room_kick、20261213_big2_deal';
  end if;
end $$;

alter table public.big2_rooms
  add column if not exists total_hands int constraint big2_rooms_total_hands_check check (total_hands in (4, 8, 16)),
  add column if not exists hand_no int not null default 0,
  add column if not exists history jsonb not null default '[]'::jsonb,
  add column if not exists host_user_id uuid,
  add column if not exists kicked_user_ids jsonb not null default '[]'::jsonb;
alter table public.big2_players
  add column if not exists user_id uuid,
  add column if not exists avatar_url text;
create index if not exists big2_players_user on public.big2_players (user_id);
comment on column public.big2_rooms.total_hands is 'big2_rounds:20261214 這場共幾局；null＝舊版程式開的房';

create or replace function public.big2_seat_join(p_room_id uuid, p_player_id text, p_name text, p_user_id uuid, p_avatar_url text)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_room big2_rooms%rowtype;
  v_mine big2_players%rowtype;
  v_seat int;
  v_n int;
begin
  if p_user_id is null then
    raise exception 'big2_seat_join：要有帳號';
  end if;
  select * into v_room from big2_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'room_not_found');
  end if;
  select * into v_mine from big2_players where room_id = p_room_id and user_id = p_user_id order by created_at limit 1;
  if found then
    -- 還在等人時重新加入：名字、大頭照換成這次的；開打後不換（這一場的名牌、對局紀錄用開打時的）
    if v_room.status = 'waiting' and (v_mine.name is distinct from p_name or v_mine.avatar_url is distinct from p_avatar_url) then
      update big2_players set name = p_name, avatar_url = p_avatar_url where id = v_mine.id;
      return jsonb_build_object('ok', true, 'rejoined', true, 'renamed', true, 'seat', v_mine.seat, 'player_id', v_mine.player_id);
    end if;
    return jsonb_build_object('ok', true, 'rejoined', true, 'renamed', false, 'seat', v_mine.seat, 'player_id', v_mine.player_id);
  end if;
  if v_room.status <> 'waiting' then
    return jsonb_build_object('error', 'started');
  end if;
  if v_room.kicked_user_ids ? p_user_id::text or v_room.kicked_ids ? p_player_id then
    return jsonb_build_object('error', 'kicked');
  end if;
  select count(*) into v_n from big2_players where room_id = p_room_id;
  if v_n >= 4 then
    return jsonb_build_object('error', 'full');
  end if;
  if exists (select 1 from big2_players where room_id = p_room_id and player_id = p_player_id) then
    return jsonb_build_object('error', 'player_taken');
  end if;
  if p_player_id = v_room.host_id and v_room.host_user_id is not null and v_room.host_user_id <> p_user_id then
    return jsonb_build_object('error', 'host_reserved');
  end if;
  select min(s) into v_seat from generate_series(0, 3) s
   where not exists (select 1 from big2_players where room_id = p_room_id and seat = s);
  insert into big2_players (room_id, player_id, name, seat, user_id, avatar_url) values (p_room_id, p_player_id, p_name, v_seat, p_user_id, p_avatar_url);
  return jsonb_build_object('ok', true, 'rejoined', false, 'seat', v_seat, 'player_id', p_player_id, 'player_count', v_n + 1);
end $$;

create or replace function public.big2_lobby_remove(p_room_id uuid, p_actor_id text, p_target_id text, p_kick boolean)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_room big2_rooms%rowtype;
  v_target big2_players%rowtype;
  v_next text;
  v_next_user uuid;
  v_host text;
  v_last jsonb;
  v_n int;
begin
  select * into v_room from big2_rooms where id = p_room_id for update;
  if not found or not exists (select 1 from big2_players where room_id = p_room_id and player_id = p_actor_id) then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  -- 開打中、打完一場等繼續、或已經打過至少一場（scores 有東西）都不能離開
  if v_room.status not in ('waiting', 'ready_check') or coalesce(v_room.scores, '{}'::jsonb) not in ('{}'::jsonb, 'null'::jsonb) then
    return jsonb_build_object('error', 'game_in_progress');
  end if;
  if p_kick then
    if v_room.host_id is distinct from p_actor_id then
      return jsonb_build_object('error', 'not_host');
    end if;
    if v_room.status = 'ready_check' then
      return jsonb_build_object('error', 'start_confirming');
    end if;
    if p_target_id = p_actor_id then
      return jsonb_build_object('error', 'cannot_kick_self');
    end if;
  elsif p_target_id is distinct from p_actor_id then
    raise exception '自己離開只能移除自己';
  end if;
  select * into v_target from big2_players where room_id = p_room_id and player_id = p_target_id;
  if not found then
    return jsonb_build_object('error', 'target_not_in_room');
  end if;

  delete from big2_players where id = v_target.id;
  select player_id, user_id into v_next, v_next_user from big2_players where room_id = p_room_id order by created_at, seat limit 1;
  if not found then
    delete from big2_rooms where id = p_room_id;
    return jsonb_build_object('ok', true, 'closed', true, 'code', v_room.code, 'host_id', null, 'player_id', v_target.player_id, 'seat', v_target.seat);
  end if;
  v_host := case when v_room.host_id is not distinct from p_target_id then v_next else v_room.host_id end;
  -- 開局確認中有人離開：這次作廢，記下原因和還沒按的人（格式同 lib/big2/startConfirm.ts）
  v_last := v_room.last_start_confirm;
  if v_room.status = 'ready_check' and coalesce(v_room.start_confirm, 'null'::jsonb) <> 'null'::jsonb then
    v_last := jsonb_build_object(
      'reason', 'seats_changed',
      'missingIds', (select coalesce(jsonb_agg(x.id order by x.n), '[]'::jsonb)
                       from jsonb_array_elements_text(v_room.start_confirm->'seatIds') with ordinality as x(id, n)
                      where not (v_room.start_confirm->'readyIds' ? x.id)),
      'at', floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  end if;
  update big2_rooms
     set status = 'waiting', ready_players = '[]'::jsonb, start_confirm = null, last_start_confirm = v_last, host_id = v_host,
         host_user_id = case when host_id is not distinct from p_target_id then v_next_user else host_user_id end,
         kicked_user_ids = case when p_kick and v_target.user_id is not null and not (kicked_user_ids ? v_target.user_id::text)
                                then kicked_user_ids || to_jsonb(v_target.user_id::text) else kicked_user_ids end,
         kicked_ids = case when p_kick and not (kicked_ids ? p_target_id) then kicked_ids || to_jsonb(p_target_id) else kicked_ids end
   where id = p_room_id;
  select count(*) into v_n from big2_players where room_id = p_room_id;
  return jsonb_build_object('ok', true, 'closed', false, 'code', v_room.code, 'host_id', v_host, 'player_id', v_target.player_id, 'seat', v_target.seat,
    'player_count', v_n, 'confirm_cancelled', v_room.status = 'ready_check');
end $$;

create or replace function public.big2_deal(p_room_id uuid, p_row_version bigint, p_statuses jsonb, p_hands jsonb, p_starter int, p_scores jsonb)
returns bigint
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_room big2_rooms%rowtype;
  v_n int;
  v_version bigint;
begin
  select * into v_room from big2_rooms where id = p_room_id for update;
  if not found or v_room.row_version <> p_row_version or not (p_statuses ? v_room.status) then
    return null;
  end if;
  if v_room.total_hands is not null and v_room.hand_no >= v_room.total_hands then
    return null; -- 局數已經打滿，不能再開下一局
  end if;
  update big2_players
     set hand = p_hands -> player_id, card_count = 13, is_finished = false, finish_order = null
   where room_id = p_room_id and p_hands ? player_id;
  get diagnostics v_n = row_count;
  if v_n <> 4 then
    raise exception '發牌對不上座位：寫了 % 家', v_n;
  end if;
  update big2_rooms
     set status = 'playing', current_turn = p_starter, round_starter = p_starter, last_play = null, pass_count = 0,
         ready_players = '[]'::jsonb, start_confirm = null, last_start_confirm = null, scores = coalesce(p_scores, scores),
         hand_no = case when total_hands is null then hand_no else hand_no + 1 end
   where id = p_room_id
   returning row_version into v_version;
  return v_version;
end $$;

comment on function public.big2_seat_join(uuid, text, text, uuid, text) is 'big2_rounds:20261214';
comment on function public.big2_lobby_remove(uuid, text, text, boolean) is 'big2_lobby:20261202 rounds:20261214';
comment on function public.big2_deal(uuid, bigint, jsonb, jsonb, int, jsonb) is 'big2_deal:20261213 rounds:20261214';
revoke all on function public.big2_seat_join(uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.big2_seat_join(uuid, text, text, uuid, text) to service_role;

commit;
