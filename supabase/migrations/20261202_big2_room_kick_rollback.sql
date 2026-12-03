-- 回滾 20261202_big2_room_kick.sql：刪掉 big2_lobby_join、big2_lobby_remove 和 big2_rooms.kicked_ids。
-- 一定要先把程式退回（新程式的加入、離開、踢人都靠這兩個函式）再跑。
-- 被踢名單會一起消失（被踢的人之後又能加入那間房），房間、座位、憑證都不動。
begin;
drop function if exists public.big2_lobby_join(uuid, text, text, text);
drop function if exists public.big2_lobby_remove(uuid, text, text, boolean);
alter table public.big2_rooms drop column if exists kicked_ids;
commit;
