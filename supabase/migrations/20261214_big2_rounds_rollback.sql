-- 回滾 20261214_big2_rounds.sql（老柯 2026-12-14）。先退程式、先跑 20261214_big2_room_cards_rollback.sql（它的函式會讀 big2_players.user_id）。
-- 還有新版程式開的房（total_hands 不是 null）時拒絕：刪掉欄位後這些房的座位沒有入座憑證，誰都動不了。先確認：
--   select code, status, hand_no, total_hands from big2_rooms where total_hands is not null;
-- 還有登入入座的座位（user_id 不是 null）時也拒絕，包括坐在舊房裡的：這種座位沒有入座憑證，退回後不能出牌、繼續、離座。先確認：
--   select r.code, r.status, p.seat, p.name from big2_players p join big2_rooms r on r.id = p.room_id where p.user_id is not null;
-- big2_lobby_remove、big2_deal 換回原文（由 20261202_big2_room_kick.sql、20261213_big2_deal.sql 擷取）。已經寫好的對局紀錄不動。
begin;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'big2_rooms' and column_name = 'total_hands') then
    if exists (select 1 from public.big2_rooms where total_hands is not null) then
      raise exception '拒絕回滾：還有新版開的大老二房（total_hands 不是 null），等它們打完或關掉再跑';
    end if;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'big2_players' and column_name = 'user_id') then
    if exists (select 1 from public.big2_players where user_id is not null) then
      raise exception '拒絕回滾：還有登入入座的座位（user_id 不是 null，舊房裡也可能有），等那些房打完或關掉再跑';
    end if;
  end if;
  if position('big2_players' in pg_get_functiondef('public.room_card_players()'::regprocedure)) > 0 then
    raise exception '拒絕回滾：要先跑 20261214_big2_room_cards_rollback.sql';
  end if;
exception when undefined_function then null; -- 沒有房卡（測試庫）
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
  select player_id into v_next from big2_players where room_id = p_room_id order by created_at, seat limit 1;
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
  update big2_players
     set hand = p_hands -> player_id, card_count = 13, is_finished = false, finish_order = null
   where room_id = p_room_id and p_hands ? player_id;
  get diagnostics v_n = row_count;
  if v_n <> 4 then
    raise exception '發牌對不上座位：寫了 % 家', v_n;
  end if;
  update big2_rooms
     set status = 'playing', current_turn = p_starter, round_starter = p_starter, last_play = null, pass_count = 0,
         ready_players = '[]'::jsonb, start_confirm = null, last_start_confirm = null, scores = coalesce(p_scores, scores)
   where id = p_room_id
   returning row_version into v_version;
  return v_version;
end $$;

comment on function public.big2_lobby_remove(uuid, text, text, boolean) is 'big2_lobby:20261202';
comment on function public.big2_deal(uuid, bigint, jsonb, jsonb, int, jsonb) is 'big2_deal:20261213';
drop function if exists public.big2_seat_join(uuid, text, text, uuid, text);
drop index if exists public.big2_players_user;
alter table public.big2_players drop column if exists user_id, drop column if exists avatar_url;
alter table public.big2_rooms drop column if exists total_hands, drop column if exists hand_no, drop column if exists history,
  drop column if exists host_user_id, drop column if exists kicked_user_ids;

commit;
