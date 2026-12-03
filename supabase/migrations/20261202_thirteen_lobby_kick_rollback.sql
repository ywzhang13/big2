-- 回滾 20261202_thirteen_lobby_kick.sql：刪掉 th_lobby_kick，th_lobby_join 換回 20261119_thirteen_lobby_rename.sql 的原文、th_lobby_leave 換回 20261118_thirteen_lobby.sql 的原文。
-- 不動任何資料：game_state.kickedUserIds 留著也沒有程式會讀。先把程式退回（不再呼叫 /api/thirteen/kick）再跑這份。
begin;

drop function if exists public.th_lobby_kick(uuid, uuid, text);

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
  v_ver := coalesce((v_gs->>'stateVersion')::int, 0) + 1;
  update th_rooms set host_id = v_host, game_state = jsonb_set(v_gs, '{stateVersion}', to_jsonb(v_ver)) where id = p_room_id;
  select count(*) into v_n from th_players where room_id = p_room_id;
  return jsonb_build_object('ok', true, 'closed', false, 'host_id', v_host, 'player_id', v_mine.player_id, 'seat', v_mine.seat,
    'player_count', v_n, 'state_version', v_ver);
end $$;

comment on function public.th_lobby_leave(uuid, uuid) is 'th_lobby:20261118';
comment on function public.th_lobby_join(uuid, text, text, uuid) is 'th_lobby:20261119';

commit;
