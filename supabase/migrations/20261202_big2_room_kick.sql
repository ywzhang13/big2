-- 大老二等人階段的入座、離座（老柯 2026-12-02 房主踢人；2026-12-03 依審伯必修改成資料庫函式）。
-- 老闆拍板：只能在開局前、還沒進開局確認時踢人；被踢的人不能再加入同一間房。
--
-- 為什麼要放進資料庫：程式分成好幾次請求做「改房間」「動座位」，中間的空檔會讓別的動作插進來——
--   ・離開／踢人：先把房間改回等人、再刪座位 → 兩步之間剩下的人（座位還是 4 個）照樣開得了局，接著座位被刪，留下三人牌局（審伯重現）
--   ・加入：先讀被踢名單、再坐下 → 踢人剛好插在中間，被踢的人又坐回來
--   ・離開／踢人做到一半失敗 → 房間改了、座位沒刪
-- 和十三支（20261118_thirteen_lobby.sql）同一個做法：先鎖住房間那一列（for update）再讀座位、檢查、寫入，同一個交易做完。
-- 開局的存檔是「row_version 還是讀到的值才寫」，更新同一列，要排隊：離開先做完 → 版本變了、開局寫不進去；開局先做完 → 這裡看到 playing、拒絕。
--
--   big2_lobby_join(房間, 玩家 id, 名字, 入座憑證雜湊) → jsonb
--     已經坐在這房 → {ok, rejoined:true, seat}（不改任何東西，憑證也不換；開局後也適用）
--     {error:'room_not_found'|'started'|'kicked'|'full'}
--     成功：存憑證雜湊、坐最小的空位 → {ok, rejoined:false, seat, player_count}
--   big2_lobby_remove(房間, 呼叫的人, 目標, 是不是踢人) → jsonb（呼叫的人是不是座位本人，由路由先用入座憑證驗過）
--     {error:'not_in_room'|'game_in_progress'|'not_host'|'start_confirming'|'cannot_kick_self'|'target_not_in_room'}
--     成功：刪座位；開局確認中有人離開 → 確認作廢、回到等人；房主離開 → 交給最早入座的人；踢人 → 記進 kicked_ids；row_version 由 trigger +1
--           → {ok, closed:false, code（房號，廣播用）, host_id, player_id, seat, player_count, confirm_cancelled}
--           房裡沒人了 → 直接刪房（一局都沒打，不寫紀錄）→ {ok, closed:true, host_id:null, player_id, seat}
--
-- big2_rooms.kicked_ids：被房主請出的玩家 id。大老二沒有登入，換瀏覽器就是新 id，擋不住（老闆 2026-12-02 接受）。
-- 名單綁在房間 uuid 上，房號重用是新房間，不會帶過去。
-- 權限：只有 service_role（伺服器路由）能執行。
-- 套用順序：先套庫再推程式（舊程式不呼叫這兩個函式、不讀這個欄位；新程式沒有函式就不能加入、離開）。
-- 回滾：20261202_big2_room_kick_rollback.sql（先退程式）。
begin;

do $$
begin
  if to_regclass('public.big2_seat_keys') is null then
    raise exception '拒絕套用：找不到 big2_seat_keys，請先套用 20261120_big2_start_confirm.sql';
  end if;
end $$;

alter table public.big2_rooms add column if not exists kicked_ids jsonb not null default '[]'::jsonb;

create or replace function public.big2_lobby_join(p_room_id uuid, p_player_id text, p_name text, p_key_hash text)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_room big2_rooms%rowtype;
  v_seat int;
  v_n int;
begin
  select * into v_room from big2_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('error', 'room_not_found');
  end if;
  select seat into v_seat from big2_players where room_id = p_room_id and player_id = p_player_id;
  if found then
    return jsonb_build_object('ok', true, 'rejoined', true, 'seat', v_seat);
  end if;
  if v_room.status <> 'waiting' then
    return jsonb_build_object('error', 'started');
  end if;
  if v_room.kicked_ids ? p_player_id then
    return jsonb_build_object('error', 'kicked');
  end if;
  select count(*) into v_n from big2_players where room_id = p_room_id;
  if v_n >= 4 then
    return jsonb_build_object('error', 'full');
  end if;
  insert into big2_seat_keys (room_id, player_id, key_hash) values (p_room_id, p_player_id, p_key_hash)
    on conflict (room_id, player_id) do update set key_hash = excluded.key_hash;
  select min(s) into v_seat from generate_series(0, 3) s
   where not exists (select 1 from big2_players where room_id = p_room_id and seat = s);
  insert into big2_players (room_id, player_id, name, seat) values (p_room_id, p_player_id, p_name, v_seat);
  return jsonb_build_object('ok', true, 'rejoined', false, 'seat', v_seat, 'player_count', v_n + 1);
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

comment on function public.big2_lobby_join(uuid, text, text, text) is 'big2_lobby:20261202';
comment on function public.big2_lobby_remove(uuid, text, text, boolean) is 'big2_lobby:20261202';
revoke all on function public.big2_lobby_join(uuid, text, text, text), public.big2_lobby_remove(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.big2_lobby_join(uuid, text, text, text), public.big2_lobby_remove(uuid, text, text, boolean) to service_role;

commit;
