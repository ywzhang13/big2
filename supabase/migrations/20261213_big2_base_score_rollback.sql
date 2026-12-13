-- 回滾 20261213_big2_base_score.sql：刪掉 big2_rooms.base_score（限制跟著刪）。
-- ⚠️ 正在打、底分不是 5 的房，刪掉之後的局會改用 5 算（已經加進 scores 的分數不變）。先用這句確認沒有這種房：
--   select code, status, base_score from big2_rooms where base_score <> 5;
-- 先退程式再跑最單純；新程式沒有這一欄也能跑（只能開底分 5 的房）。
begin;
alter table public.big2_rooms drop column if exists base_score;
commit;
