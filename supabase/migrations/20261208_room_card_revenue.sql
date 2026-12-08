-- 房卡後台「收益」查詢（老柯 2026-12-08；阿妍房卡資料流地圖 roomcard-revenue-map-2026-12-08.md 第 ⑤ 節甲案）。要先套 20261120_room_cards.sql。
-- 只新增一個唯讀函式 room_card_revenue_daily，不改任何資料表、不改既有函式、不碰扣卡和充值邏輯。
--   room_card_revenue_daily(排除的帳號, 排除的操作人) → jsonb 陣列，每個有資料的台北日期一筆，舊到新：
--     { day: 'YYYY-MM-DD'（台北日期）, topup: 充值張數, reclaim: 回收張數, mahjong: 麻將扣卡, thirteen: 十三支扣卡, charge: 扣卡合計 }（都是正數）
--   ・日期照台北時間分（created_at at time zone 'Asia/Taipei'），晚上 8 點以後的帳不會算到隔天
--   ・排除的帳號：老闆帳號（老闆不扣卡，本來就沒有帳；保險起見再排除一次，同 room_card_ledger_all）
--   ・排除的操作人：上線時一次性補記的「斗內欠款轉房卡」（不是老闆賣出、也不是玩家用掉的卡）
--   ・今天／本週／本月／全部由程式拿這份每日加總算（台北的日、週一、1 號都對齊日期邊界）
-- 權限：只有 service_role 能執行。回滾：20261208_room_card_revenue_rollback.sql（刪掉這個函式）。
begin;

do $$
begin
  if to_regclass('public.room_card_ledger') is null then
    raise exception '拒絕套用：找不到 room_card_ledger，請先套用 20261120_room_cards.sql';
  end if;
  if to_regprocedure('public.room_card_revenue_daily(uuid, text)') is not null then
    raise exception '拒絕套用：room_card_revenue_daily 已經存在（這份已經套用過）';
  end if;
end $$;

create function public.room_card_revenue_daily(p_skip uuid default null, p_skip_actor text default null)
returns jsonb
language sql
stable
set search_path = public
as $$
  with d as (
    select (created_at at time zone 'Asia/Taipei')::date as day,
           coalesce(sum(delta) filter (where kind = 'topup'), 0) as topup,
           coalesce(-sum(delta) filter (where kind = 'reclaim'), 0) as reclaim,
           coalesce(-sum(delta) filter (where kind = 'charge' and game = 'mahjong'), 0) as mahjong,
           coalesce(-sum(delta) filter (where kind = 'charge' and game = 'thirteen'), 0) as thirteen,
           coalesce(-sum(delta) filter (where kind = 'charge'), 0) as charge
      from room_card_ledger
     where (p_skip is null or user_id <> p_skip) and (p_skip_actor is null or actor <> p_skip_actor)
     group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('day', to_char(day, 'YYYY-MM-DD'), 'topup', topup, 'reclaim', reclaim,
           'mahjong', mahjong, 'thirteen', thirteen, 'charge', charge) order by day), '[]'::jsonb)
    from d
$$;

revoke all on function public.room_card_revenue_daily(uuid, text) from public, anon, authenticated;
grant execute on function public.room_card_revenue_daily(uuid, text) to service_role;
comment on function public.room_card_revenue_daily(uuid, text) is 'room_card_revenue:20261208';

commit;
