-- 大老二房主踢人（老柯 2026-12-02，老闆拍板：只能開局前、還沒進開局確認；被踢的人不能再加入同一房）。
-- 只加一個欄位：big2_rooms.kicked_ids（被房主請出的玩家 id 清單，join 看到就回 403 kicked）。
-- 大老二沒有登入，玩家 id 是瀏覽器自己產生的：換瀏覽器或清掉資料就是新 id，擋不住（老闆 2026-12-02 接受）。
-- 名單綁在房間 uuid 上：房號重用是新房間，不會帶過去。資料表只有伺服器（service role）能讀寫（20261127_big2_rls_enforce.sql），不用改權限。
-- 套用順序：先套庫再推程式（舊程式不讀這個欄位；新程式讀不到欄位會查詢失敗）。
-- 回滾：20261202_big2_room_kick_rollback.sql（先退程式再刪欄位）。
begin;
alter table public.big2_rooms add column if not exists kicked_ids jsonb not null default '[]'::jsonb;
commit;
