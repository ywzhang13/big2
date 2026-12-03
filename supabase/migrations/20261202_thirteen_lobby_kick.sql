-- 十三支房主踢人（老柯 2026-12-02，老闆拍板：只能在開局前、還沒進開局確認時踢；被踢的人不能再加入同一房，但可以觀戰）。
--   th_lobby_kick(房間, 房主帳號, 目標玩家 id) → jsonb
--     {error:'not_in_room'|'game_in_progress'|'not_host'|'start_confirming'|'cannot_kick_self'|'target_not_in_room'}
--     成功：鎖房間那一列 → 刪目標座位 → 目標帳號記進 game_state.kickedUserIds → 牌局版本 +1
--           → {ok, host_id, player_id, seat, player_count, state_version}（房主不會被踢，所以不會空房、不用交接房主）
--   th_lobby_join：同 20261119，只多一項：被記在 kickedUserIds 的帳號回 {error:'kicked'}（排在「認回原座位」和「已開局」之後）
--   th_lobby_leave：同 20261118，只多一項：開局確認中有人離開，在同一個交易裡作廢確認，回應多 missing_ids（還沒按同意的人；沒有確認＝null）
-- 被踢名單存在房間 game_state 上：房號重用時是新房間，不會帶過去；房主離開交接後名單照舊有效。
-- 權限：只有 service_role 能執行。回滾：20261202_thirteen_lobby_kick_rollback.sql（刪 th_lobby_kick、th_lobby_join 換回 20261119、th_lobby_leave 換回 20261118 原文；不動資料）。
-- 套用順序：先套庫再推程式（舊程式不呼叫 th_lobby_kick；新的 th_lobby_join 只多回一種錯誤，舊程式當 500 處理，所以先套庫安全）。
begin;

do $$
begin
  if to_regprocedure('public.th_lobby_join(uuid, text, text, uuid)') is null or to_regprocedure('public.th_lobby_leave(uuid, uuid)') is null then
    raise exception '拒絕套用：找不到 th_lobby_join／th_lobby_leave，請先套用 20261118_thirteen_lobby.sql、20261119_thirteen_lobby_rename.sql';
  end if;
end $$;

create or replace function public.th_lobby_join(p_room_id uuid, p_player_id text, p_name text, p_user_id uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_room th_rooms%rowtype;
  v_mine th_players%rowtype;
  v_seat int;
  v_ver int;
begin
  select * into v_room from th_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'room_not_found');
  end if;
  select * into v_mine from th_players where room_id = p_room_id and user_id = p_user_id order by created_at limit 1;
  if found then
    -- 共用開房流程（2026-11-19）：還在等人時重新加入，名字換成這次送來的，牌局版本 +1（同桌重抓就看到新名字）；
    -- 已經開打就不換（這一場的名牌、對局紀錄用開打時的名字，新名字下一場才用）
    if v_room.status = 'waiting' and v_mine.name is distinct from p_name then
      update th_players set name = p_name where id = v_mine.id;
      v_ver := coalesce((v_room.game_state->>'stateVersion')::int, 0) + 1;
      update th_rooms set game_state = jsonb_set(coalesce(game_state, '{}'::jsonb), '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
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
  if (select count(*) from th_players where room_id = p_room_id) >= 4 then
    return jsonb_build_object('error', 'full');
  end if;
  if exists (select 1 from th_players where room_id = p_room_id and player_id = p_player_id) then
    return jsonb_build_object('error', 'player_taken');
  end if;
  -- 房主的座位只有房主帳號能坐（房主離開交接後，換成新房主的座位和帳號）
  if p_player_id = v_room.host_id and (v_room.game_state->>'hostUserId') is distinct from p_user_id::text then
    return jsonb_build_object('error', 'host_reserved');
  end if;
  select min(s) into v_seat from generate_series(0, 3) s
   where not exists (select 1 from th_players where room_id = p_room_id and seat = s);
  insert into th_players (room_id, player_id, name, seat, user_id) values (p_room_id, p_player_id, p_name, v_seat, p_user_id);
  v_ver := coalesce((v_room.game_state->>'stateVersion')::int, 0) + 1;
  update th_rooms set game_state = jsonb_set(coalesce(game_state, '{}'::jsonb), '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
  return jsonb_build_object('ok', true, 'rejoined', false, 'seat', v_seat, 'player_id', p_player_id, 'state_version', v_ver);
end $$;

create or replace function public.th_lobby_leave(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_room th_rooms%rowtype;
  v_mine th_players%rowtype;
  v_next th_players%rowtype;
  v_host text;
  v_gs jsonb;
  v_ver int;
  v_n int;
  v_sc jsonb;
  v_missing jsonb;
begin
  select * into v_room from th_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  select * into v_mine from th_players where room_id = p_room_id and user_id = p_user_id order by created_at limit 1;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  if v_room.status <> 'waiting' then
    return jsonb_build_object('error', 'game_in_progress');
  end if;
  delete from th_players where id = v_mine.id;
  select * into v_next from th_players where room_id = p_room_id order by created_at, id limit 1;
  if not found then
    delete from th_rooms where id = p_room_id;
    return jsonb_build_object('ok', true, 'closed', true, 'host_id', null, 'player_id', v_mine.player_id, 'seat', v_mine.seat);
  end if;
  v_gs := coalesce(v_room.game_state, '{}'::jsonb);
  v_host := v_room.host_id;
  if v_room.host_id is not distinct from v_mine.player_id then
    v_host := v_next.player_id;
    v_gs := jsonb_set(v_gs, '{hostUserId}', coalesce(to_jsonb(v_next.user_id::text), 'null'::jsonb));
  end if;
  -- 開局確認中有人離開：在同一個交易裡作廢（2026-12-03；原本由路由之後另外存一次，那次失敗會留下名單對不上的確認）。格式同 lib/thirteen/startConfirm.ts
  v_sc := coalesce(v_gs->'startConfirm', 'null'::jsonb);
  if v_sc <> 'null'::jsonb then
    select coalesce(jsonb_agg(x.id order by x.n), '[]'::jsonb) into v_missing
      from jsonb_array_elements_text(v_sc->'seatIds') with ordinality as x(id, n)
     where not (v_sc->'readyIds' ? x.id);
    v_gs := v_gs || jsonb_build_object('startConfirm', null, 'lastStartConfirm', jsonb_build_object(
      'reason', 'seats_changed', 'missingIds', v_missing, 'at', floor(extract(epoch from clock_timestamp()) * 1000)::bigint));
  end if;
  v_ver := coalesce((v_gs->>'stateVersion')::int, 0) + 1;
  update th_rooms set host_id = v_host, game_state = jsonb_set(v_gs, '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
  select count(*) into v_n from th_players where room_id = p_room_id;
  return jsonb_build_object('ok', true, 'closed', false, 'host_id', v_host, 'player_id', v_mine.player_id, 'seat', v_mine.seat,
    'player_count', v_n, 'state_version', v_ver, 'missing_ids', v_missing);
end $$;

create or replace function public.th_lobby_kick(p_room_id uuid, p_host_user_id uuid, p_target_player_id text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_room th_rooms%rowtype;
  v_host th_players%rowtype;
  v_target th_players%rowtype;
  v_gs jsonb;
  v_ver int;
  v_n int;
begin
  select * into v_room from th_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  select * into v_host from th_players where room_id = p_room_id and user_id = p_host_user_id order by created_at limit 1;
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
  select * into v_target from th_players where room_id = p_room_id and player_id = p_target_player_id limit 1;
  if not found then
    return jsonb_build_object('error', 'target_not_in_room');
  end if;
  delete from th_players where id = v_target.id;
  v_gs := coalesce(v_room.game_state, '{}'::jsonb);
  if v_target.user_id is not null and not (coalesce(v_gs->'kickedUserIds', '[]'::jsonb) ? v_target.user_id::text) then
    v_gs := jsonb_set(v_gs, '{kickedUserIds}', coalesce(v_gs->'kickedUserIds', '[]'::jsonb) || to_jsonb(v_target.user_id::text));
  end if;
  v_ver := coalesce((v_gs->>'stateVersion')::int, 0) + 1;
  update th_rooms set game_state = jsonb_set(v_gs, '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
  select count(*) into v_n from th_players where room_id = p_room_id;
  return jsonb_build_object('ok', true, 'host_id', v_room.host_id, 'player_id', v_target.player_id, 'seat', v_target.seat,
    'player_count', v_n, 'state_version', v_ver);
end $$;

comment on function public.th_lobby_join(uuid, text, text, uuid) is 'th_lobby:20261202';
comment on function public.th_lobby_leave(uuid, uuid) is 'th_lobby:20261202';
comment on function public.th_lobby_kick(uuid, uuid, text) is 'th_lobby:20261202';
revoke all on function public.th_lobby_kick(uuid, uuid, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.th_lobby_kick(uuid, uuid, text) from anon, authenticated;
    grant execute on function public.th_lobby_kick(uuid, uuid, text) to service_role;
  end if;
end $$;

commit;
