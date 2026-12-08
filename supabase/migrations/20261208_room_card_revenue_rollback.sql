-- 回滾 20261208_room_card_revenue.sql：只刪掉唯讀函式 room_card_revenue_daily，資料表和資料都不動。
-- 回滾後 /api/admin/cards/revenue 會回 500（其他房卡功能、扣卡、充值不受影響）；要一起退回程式或先拿掉收益頁籤。
begin;
drop function if exists public.room_card_revenue_daily(uuid, text);
commit;
