-- 遊戲大廳 K1（決策 266／269，老柯 2026-12-18；設計見 .tmp/lobby-2026-12-18/大廳-探路.md 第三、四節）
--   ① 四張房間表加 is_public（列表只列公開房）。資料庫預設 false：上線那一刻已經開著的房一律當私人，房號照樣進得去；
--      新房預設公開由開房 API 處理（K2：沒帶 isPublic 就寫 true）
--   ② mj_players、th_players、pr_players 加 avatar_url（入座時的 LINE 大頭照，K3 寫入；舊座位是 null）。big2_players 已經有（20261214_big2_rounds）
--   ③ 新函式 mj_spectate_respond_capped：同意觀戰時，每桌最多 p_cap 位「不同的」已同意觀戰者（伺服器傳 10）。
--      先用交易內 advisory lock 鎖住這一桌，再數人數，兩個同意同時進來也不會超過上限。
--      回傳 jsonb：{"ok":true} 改到了；{"ok":false,"reason":"full"} 滿了、這筆維持 pending 不動；{"ok":false,"reason":"gone"} 找不到有效的 pending（過期、已處理、request_id 不對）
--      人數＝這一桌 status='approved' 的不同 spectator_id；同一人被兩家同意只算 1 位，已經被這桌別家同意的人不受上限擋。pending、rejected、revoked 都不算
--      拒絕不受上限影響。舊函式 mj_spectate_respond 保留不動（舊程式、退回後還要用）
-- 對舊程式的影響：沒有。新欄位都有預設或可為 null，舊程式不讀不寫；新函式舊程式不會呼叫。可以先套庫、舊程式照跑。
-- 權限：新函式只給 service_role。四款觀戰都走 mj_spectate（lib/spectate/store.ts），所以上限四款一起生效（K5 改呼叫新函式後）。
-- 可以重複套用。回滾：先退程式 → 20261218_lobby_k1_rollback.sql。
begin;

do $$
begin
  if to_regclass('public.mj_spectate') is null
     or to_regprocedure('public.mj_spectate_respond(text, text, uuid, boolean, int, timestamptz)') is null then
    raise exception '拒絕套用：要先套 20261030_mahjong_spectate';
  end if;
  if to_regclass('public.th_rooms') is null or to_regclass('public.pr_rooms') is null
     or to_regclass('public.mj_rooms') is null or to_regclass('public.big2_rooms') is null then
    raise exception '拒絕套用：四張房間表要先存在（20261116_thirteen_rooms、20261209_pickred_rooms）';
  end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'mj_spectate_respond_capped'
             and obj_description(oid, 'pg_proc') is distinct from 'lobby:20261218') then
    raise exception '拒絕套用：mj_spectate_respond_capped 已經存在，而且不是這份 migration 建的';
  end if;
  -- 欄位歸屬：七個欄位加上時都會標註 'lobby:20261218'；已經有同名欄位卻沒有這個標註（不是這份加的）就整份拒絕，退回時才不會刪錯
  if exists (select 1 from pg_attribute a
             join (values ('mj_rooms', 'is_public'), ('th_rooms', 'is_public'), ('big2_rooms', 'is_public'), ('pr_rooms', 'is_public'),
                          ('mj_players', 'avatar_url'), ('th_players', 'avatar_url'), ('pr_players', 'avatar_url')) v(t, c)
               on a.attrelid = to_regclass('public.' || v.t) and a.attname = v.c and not a.attisdropped
             where col_description(a.attrelid, a.attnum) is distinct from 'lobby:20261218') then
    raise exception '拒絕套用：is_public／avatar_url 已經存在，而且不是這份 migration 加的';
  end if;
end $$;

-- ① 公開／私人（加常數預設值的欄位不會重寫整張表）
alter table public.mj_rooms add column if not exists is_public boolean not null default false;
alter table public.th_rooms add column if not exists is_public boolean not null default false;
alter table public.big2_rooms add column if not exists is_public boolean not null default false;
alter table public.pr_rooms add column if not exists is_public boolean not null default false;

-- ② 座位頭像
alter table public.mj_players add column if not exists avatar_url text;
alter table public.th_players add column if not exists avatar_url text;
alter table public.pr_players add column if not exists avatar_url text;

comment on column public.mj_rooms.is_public is 'lobby:20261218';
comment on column public.th_rooms.is_public is 'lobby:20261218';
comment on column public.big2_rooms.is_public is 'lobby:20261218';
comment on column public.pr_rooms.is_public is 'lobby:20261218';
comment on column public.mj_players.avatar_url is 'lobby:20261218';
comment on column public.th_players.avatar_url is 'lobby:20261218';
comment on column public.pr_players.avatar_url is 'lobby:20261218';

-- ③ 有上限的同意／拒絕。p_now 只給測試用，正式一律用資料庫時間
create or replace function public.mj_spectate_respond_capped(
  p_room_id text,
  p_target_id text,
  p_request_id uuid,
  p_approve boolean,
  p_window_ms int,
  p_cap int,
  p_now timestamptz default null
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_spectator text;
begin
  -- 鎖這一桌：同一桌的同意依序處理，後到的等前一個交易提交後才數人數
  perform pg_advisory_xact_lock(hashtextextended('mj_spectate_room:' || p_room_id, 0));
  select spectator_id into v_spectator from mj_spectate
   where room_id = p_room_id and target_player_id = p_target_id and request_id = p_request_id
     and status = 'pending' and requested_at > v_now - make_interval(secs => p_window_ms / 1000.0);
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if p_approve
     and not exists (select 1 from mj_spectate where room_id = p_room_id and spectator_id = v_spectator and status = 'approved')
     and (select count(distinct spectator_id) from mj_spectate where room_id = p_room_id and status = 'approved') >= p_cap then
    return jsonb_build_object('ok', false, 'reason', 'full');
  end if;
  -- 申請、關房刪除不拿這把鎖：讀完之後這筆可能已被新申請換掉（request_id 變了）或刪掉。
  -- 所以寫入時再限定同一筆、還有效的 pending，照實際改到幾筆回結果（被擋住的列會等對方提交，再用新版本重新比對條件）
  update mj_spectate
     set status = case when p_approve then 'approved' else 'rejected' end, responded_at = v_now
   where room_id = p_room_id and target_player_id = p_target_id and request_id = p_request_id
     and status = 'pending' and requested_at > v_now - make_interval(secs => p_window_ms / 1000.0);
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  return jsonb_build_object('ok', true);
end $$;

comment on function public.mj_spectate_respond_capped(text, text, uuid, boolean, int, int, timestamptz) is 'lobby:20261218';
revoke all on function public.mj_spectate_respond_capped(text, text, uuid, boolean, int, int, timestamptz) from public, anon, authenticated;
grant execute on function public.mj_spectate_respond_capped(text, text, uuid, boolean, int, int, timestamptz) to service_role;

-- 自我檢查：公開金鑰不能執行新函式
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.mj_spectate_respond_capped(text, text, uuid, boolean, int, int, timestamptz)', 'execute') then
      raise exception '觀戰上限函式鎖權限沒有完成：% 還能執行，整份不生效', r;
    end if;
  end loop;
end $$;

commit;
