-- 回滾 20261203_mj_lobby_seats.sql：刪掉 mj_lobby_join、mj_lobby_remove。不動任何資料。
-- 一定要先把程式退回（新程式的加入、離開、踢人都靠這兩個函式）再跑。
begin;
drop function if exists public.mj_lobby_join(uuid, text, text, uuid);
drop function if exists public.mj_lobby_remove(uuid, uuid, text);
commit;
