-- 大老二解散投票（決策 136、139，老柯 2026-12-14）。規則同撿紅點（lib/pickred/leave.ts）。
--   ① big2_rooms 加兩欄：leave_request（進行中的解散投票，沒有＝null）、last_action_at（最後一次牌局動作的時間；null＝還不知道，不會判人卡住）
--   ② 新 trigger：發牌、出牌、過、按下一局（這些欄位有變）時更新 last_action_at；發起、投票不算牌局動作。寫在資料庫，每一條路都不會漏
-- 對舊程式的影響：沒有（新欄位可為 null，舊程式不讀）。可以先套庫、可以重複套用。
-- 套用順序：20261214_big2_rounds.sql → 20261214_big2_room_cards.sql → 這一份 → 推程式。
-- 回滾：先退程式 → 20261214_big2_vote_rollback.sql（要退後兩份的話，這份先退）。
begin;

alter table public.big2_rooms
  add column if not exists leave_request jsonb,
  add column if not exists last_action_at timestamptz;

create or replace function public.big2_touch_action()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.last_action_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.big2_touch_action() from public, anon, authenticated;

drop trigger if exists trg_big2_rooms_action on public.big2_rooms;
create trigger trg_big2_rooms_action before update on public.big2_rooms
  for each row
  when ((old.status, old.current_turn, old.last_play, old.pass_count, old.ready_players)
        is distinct from (new.status, new.current_turn, new.last_play, new.pass_count, new.ready_players))
  execute function public.big2_touch_action();

comment on column public.big2_rooms.leave_request is 'big2_vote:20261214 進行中的解散投票';

commit;
