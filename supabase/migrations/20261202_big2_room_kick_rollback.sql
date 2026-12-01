-- 回滾 20261202_big2_room_kick.sql：刪掉 big2_rooms.kicked_ids。先把程式退回（不再讀這個欄位）再跑。
-- 被踢名單會一起消失（被踢的人之後又能加入那間房），沒有其他資料受影響。
begin;
alter table public.big2_rooms drop column if exists kicked_ids;
commit;
