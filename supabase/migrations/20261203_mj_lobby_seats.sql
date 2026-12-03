-- 麻將等人階段的入座、離座（老柯 2026-12-03，房主踢人的審查必修）：兩個資料庫函式，做法同十三支 th_lobby_join／th_lobby_leave／th_lobby_kick。
-- 為什麼要放進資料庫：原本「刪座位 → 條件寫入房間 → 失敗再把座位補回」是好幾次請求，中間的空檔——
--   ・踢人：座位已經刪、被踢名單還沒寫 → 被踢的人趁空檔又坐回來
--   ・開局剛好在刪座位前讀完 4 家、先存檔成功 → 座位要補回去；補回前如果有人坐進那個位子，牌局裡的人和座位表就對不上
--   ・最後一人離開、關房之前有人加入 → 新加入的人跟著房間被刪掉
--   ・伺服器在中途斷掉 → 座位沒補回
-- 先鎖住房間那一列（for update）再讀座位、檢查、寫入，同一個交易做完。開局、開局確認的存檔都是「game_state.stateVersion 對得上才寫」，更新同一列，要排隊。
--
--   mj_lobby_join(房間, 玩家 id, 名字, 帳號) → jsonb（登入、遊客房、暫停帳號由路由先檢查）
--     同帳號已經坐在這房 → {ok, rejoined:true, seat, player_id}（不改任何東西）
--     {error:'room_not_found'|'player_taken'|'started'|'kicked'|'full'}
--     成功：坐最小的空位 → {ok, rejoined:false, seat, player_id, player_count}
--   mj_lobby_remove(房間, 呼叫的帳號, 要踢的玩家 id；null＝自己離開) → jsonb
--     {error:'not_in_room'|'game_in_progress'|'not_host'|'start_confirming'|'cannot_kick_self'|'target_not_in_room'}
--     成功：刪座位；開局確認中有人離開 → 確認作廢；房主離開 → 交給最早入座的人；踢人 → 帳號記進 game_state.kickedUserIds；牌局版本 +1
--           → {ok, closed:false, code（房號，廣播用）, host_id, player_id, seat, player_count, missing_ids（確認作廢才有，否則 null）, game_state}
--           房裡沒人了 → 直接刪房（一局都沒打，不寫紀錄）→ {ok, closed:true, host_id:null, player_id, seat}
-- 不改任何資料表、不動現有資料。權限：只有 service_role（伺服器路由）能執行。
-- 套用順序：先套庫再推程式。回滾：20261203_mj_lobby_seats_rollback.sql（先退程式）。
begin;

do $$
begin
  if to_regclass('public.mj_rooms') is null or to_regclass('public.mj_players') is null then
    raise exception '拒絕套用：找不到 mj_rooms／mj_players';
  end if;
end $$;

create or replace function public.mj_lobby_join(p_room_id uuid, p_player_id text, p_name text, p_user_id uuid)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_status text;
  v_gs jsonb;
  v_mine mj_players%rowtype;
  v_seat int;
  v_n int;
begin
  select status, game_state into v_status, v_gs from mj_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'room_not_found');
  end if;
  select * into v_mine from mj_players where room_id = p_room_id and user_id = p_user_id order by created_at limit 1;
  if found then
    return jsonb_build_object('ok', true, 'rejoined', true, 'seat', v_mine.seat, 'player_id', v_mine.player_id);
  end if;
  if exists (select 1 from mj_players where room_id = p_room_id and player_id = p_player_id) then
    return jsonb_build_object('error', 'player_taken');
  end if;
  if v_status <> 'waiting' then
    return jsonb_build_object('error', 'started');
  end if;
  if coalesce(v_gs->'kickedUserIds', '[]'::jsonb) ? p_user_id::text then
    return jsonb_build_object('error', 'kicked');
  end if;
  select count(*) into v_n from mj_players where room_id = p_room_id;
  if v_n >= 4 then
    return jsonb_build_object('error', 'full');
  end if;
  select min(s) into v_seat from generate_series(0, 3) s
   where not exists (select 1 from mj_players where room_id = p_room_id and seat = s);
  insert into mj_players (room_id, player_id, name, seat, user_id) values (p_room_id, p_player_id, p_name, v_seat, p_user_id);
  return jsonb_build_object('ok', true, 'rejoined', false, 'seat', v_seat, 'player_id', p_player_id, 'player_count', v_n + 1);
end $$;

create or replace function public.mj_lobby_remove(p_room_id uuid, p_user_id uuid, p_target_player_id text default null)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_room mj_rooms%rowtype;
  v_me mj_players%rowtype;
  v_target mj_players%rowtype;
  v_next text;
  v_host text;
  v_gs jsonb;
  v_sc jsonb;
  v_missing jsonb;
  v_n int;
begin
  select * into v_room from mj_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  select * into v_me from mj_players where room_id = p_room_id and user_id = p_user_id order by created_at limit 1;
  if not found then
    return jsonb_build_object('error', 'not_in_room');
  end if;
  if v_room.status <> 'waiting' then
    return jsonb_build_object('error', 'game_in_progress');
  end if;
  v_gs := coalesce(v_room.game_state, '{}'::jsonb);
  v_sc := coalesce(v_gs->'startConfirm', 'null'::jsonb);
  v_target := v_me;
  if p_target_player_id is not null then
    if v_room.host_id is distinct from v_me.player_id then
      return jsonb_build_object('error', 'not_host');
    end if;
    if v_sc <> 'null'::jsonb then
      return jsonb_build_object('error', 'start_confirming');
    end if;
    if p_target_player_id = v_me.player_id then
      return jsonb_build_object('error', 'cannot_kick_self');
    end if;
    select * into v_target from mj_players where room_id = p_room_id and player_id = p_target_player_id;
    if not found then
      return jsonb_build_object('error', 'target_not_in_room');
    end if;
  end if;

  delete from mj_players where id = v_target.id;
  select player_id into v_next from mj_players where room_id = p_room_id order by created_at, seat limit 1;
  if not found then
    delete from mj_rooms where id = p_room_id;
    return jsonb_build_object('ok', true, 'closed', true, 'code', v_room.code, 'host_id', null, 'player_id', v_target.player_id, 'seat', v_target.seat);
  end if;
  v_host := case when v_room.host_id is not distinct from v_target.player_id then v_next else v_room.host_id end;
  -- 開局確認中有人離開：這次作廢，記下原因和還沒按的人（格式同 lib/mahjong/startConfirm.ts）
  if v_sc <> 'null'::jsonb then
    select coalesce(jsonb_agg(x.id order by x.n), '[]'::jsonb) into v_missing
      from jsonb_array_elements_text(v_sc->'seatIds') with ordinality as x(id, n)
     where not (v_sc->'readyIds' ? x.id);
    v_gs := v_gs || jsonb_build_object('startConfirm', null, 'lastStartConfirm', jsonb_build_object(
      'reason', 'seats_changed', 'missingIds', v_missing, 'at', floor(extract(epoch from clock_timestamp()) * 1000)::bigint));
  end if;
  if p_target_player_id is not null and v_target.user_id is not null
     and not (coalesce(v_gs->'kickedUserIds', '[]'::jsonb) ? v_target.user_id::text) then
    v_gs := v_gs || jsonb_build_object('kickedUserIds', coalesce(v_gs->'kickedUserIds', '[]'::jsonb) || to_jsonb(v_target.user_id::text));
  end if;
  v_gs := v_gs || jsonb_build_object('stateVersion', coalesce((v_gs->>'stateVersion')::int, 0) + 1);
  update mj_rooms set host_id = v_host, game_state = v_gs where id = p_room_id;
  select count(*) into v_n from mj_players where room_id = p_room_id;
  return jsonb_build_object('ok', true, 'closed', false, 'code', v_room.code, 'host_id', v_host, 'player_id', v_target.player_id, 'seat', v_target.seat,
    'player_count', v_n, 'missing_ids', v_missing, 'game_state', v_gs);
end $$;

comment on function public.mj_lobby_join(uuid, text, text, uuid) is 'mj_lobby:20261203';
comment on function public.mj_lobby_remove(uuid, uuid, text) is 'mj_lobby:20261203';
revoke all on function public.mj_lobby_join(uuid, text, text, uuid), public.mj_lobby_remove(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.mj_lobby_join(uuid, text, text, uuid), public.mj_lobby_remove(uuid, uuid, text) to service_role;

commit;
