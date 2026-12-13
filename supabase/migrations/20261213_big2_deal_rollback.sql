-- 回滾 20261213_big2_deal.sql：刪掉 big2_deal。不動任何資料。
-- ⚠️ 一定要先把程式退回（新程式發牌靠這個函式，先刪會開不了局）。和 20261213_big2_base_score_rollback.sql 先後都可以。
begin;
drop function if exists public.big2_deal(uuid, bigint, jsonb, jsonb, int, jsonb);
commit;
