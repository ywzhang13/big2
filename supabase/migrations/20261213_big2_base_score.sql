-- 大老二底分（決策 126，老闆 2026-12-13：建房時可以選剩一張牌扣幾分，原本固定 5）。
-- 只新增一個欄位：big2_rooms.base_score int，not null、預設 5、只能 1～100。
--   舊房和正在打的房都是 5，分數不變。有固定預設值，不會重寫整張表；不動權限、trigger、函式。
-- 相容：舊程式不讀也不寫這一欄，先套或後套都不影響；新程式在欄位還沒加時，底分 5 照常建房，其他底分回 503 base_score_unavailable。
-- 建議先套 migration、再推程式。
-- 回滾：20261213_big2_base_score_rollback.sql
begin;

do $$
begin
  if to_regclass('public.big2_rooms') is null then
    raise exception '拒絕套用：找不到 big2_rooms';
  end if;
end $$;

alter table public.big2_rooms add column if not exists base_score int not null default 5
  constraint big2_rooms_base_score_check check (base_score between 1 and 100);
comment on column public.big2_rooms.base_score is 'big2_base_score:20261213 底分（剩一張牌扣幾分），建房時決定';

commit;
