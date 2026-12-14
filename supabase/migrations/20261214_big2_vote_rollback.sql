-- 回滾 20261214_big2_vote.sql（老柯 2026-12-14）。先退程式。進行中的解散投票會消失，牌局、分數、房卡都不受影響。可以重複跑。
begin;
drop trigger if exists trg_big2_rooms_action on public.big2_rooms;
drop function if exists public.big2_touch_action();
alter table public.big2_rooms drop column if exists leave_request, drop column if exists last_action_at;
commit;
