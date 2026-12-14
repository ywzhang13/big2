-- 大老二房卡（決策 135、136，老柯 2026-12-14）：每局發牌成功後每人扣 1 張。要在 20261214_big2_rounds.sql 之後套（room_card_players 要讀 big2_players.user_id）。
-- 只改函式和一個檢查限制，不改也不刪任何帳；其他三款的規則一字不變。四段都照抄 20261209_pickred_room_cards.sql，只多大老二：
--   ① room_card_ledger.game 的限制加上 'big2'  ② room_card_charge 的遊戲檢查加上 'big2'（同一人同一房同一局只扣一次，照舊）
--   ③ room_card_players：「正在打的房」也看大老二  ④ room_card_revenue_daily：多一欄 big2（charge 合計本來就含所有遊戲）
-- 對舊程式的影響：沒有（參數、回傳型別不變，收益多一欄舊程式不讀）。可以重複套用。回滾：20261214_big2_room_cards_rollback.sql。
begin;

do $$
begin
  if to_regprocedure('public.room_card_charge(text, text, text, integer, uuid[], timestamptz)') is null or to_regclass('public.pr_players') is null then
    raise exception '拒絕套用：要先套 20261209_pickred_rooms、20261209_pickred_room_cards';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'big2_players' and column_name = 'user_id') then
    raise exception '拒絕套用：big2_players 沒有 user_id，請先套 20261214_big2_rounds.sql';
  end if;
end $$;

-- ① 帳本可以記大老二
alter table public.room_card_ledger drop constraint room_card_ledger_game_check;
alter table public.room_card_ledger add constraint room_card_ledger_game_check check (game in ('mahjong', 'thirteen', 'pickred', 'big2'));

-- ② 扣卡（照抄 20261209_pickred_room_cards.sql，遊戲多一個 big2）
create or replace function public.room_card_charge(p_game text, p_room_id text, p_room_code text, p_hand_no integer, p_users uuid[], p_now timestamptz default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_user uuid;
  v_balance integer;
  v_n integer := 0;
begin
  if p_game not in ('mahjong', 'thirteen', 'pickred', 'big2') or p_room_id is null or p_hand_no is null or p_hand_no < 1 then
    raise exception 'room_card_charge：參數不對';
  end if;
  for v_user in select distinct u from unnest(coalesce(p_users, '{}')) u where u is not null order by 1 loop
    if exists (select 1 from auth.users where id = v_user and coalesce(raw_app_meta_data->>'guest', '') = 'true') then
      continue; -- 遊客不扣
    end if;
    insert into room_card_accounts (user_id, updated_at) values (v_user, v_now) on conflict (user_id) do nothing;
    perform 1 from room_card_accounts where user_id = v_user for update; -- 同一人的扣卡、充值、回收排隊
    if exists (select 1 from room_card_ledger where user_id = v_user and kind = 'charge' and game = p_game and room_id = p_room_id and hand_no = p_hand_no) then
      continue; -- 這一把已經扣過
    end if;
    update room_card_accounts set balance = balance - 1, updated_at = v_now where user_id = v_user returning balance into v_balance;
    insert into room_card_ledger (user_id, kind, delta, balance_after, game, room_id, room_code, hand_no, actor, created_at)
    values (v_user, 'charge', -1, v_balance, p_game, p_room_id, p_room_code, p_hand_no, 'system', v_now);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
comment on function public.room_card_charge(text, text, text, integer, uuid[], timestamptz) is 'room_cards:20261120 charge_definer pickred:20261209 big2:20261214';

-- ③ 後台玩家名單的「正在打的房」（照抄 20261209_pickred_room_cards.sql；大老二局間 status 是 finished、整場還沒完，也算正在打）
create or replace function public.room_card_players()
returns table (user_id uuid, balance integer, suspended_at timestamptz, last_topup_at timestamptz, last_charge_at timestamptz,
  playing_game text, playing_code text)
language sql
stable
set search_path = public
as $$
  select a.user_id, a.balance, a.suspended_at,
    (select max(l.created_at) from room_card_ledger l where l.user_id = a.user_id and l.kind = 'topup'),
    (select max(l.created_at) from room_card_ledger l where l.user_id = a.user_id and l.kind = 'charge'),
    p.game, p.code
  from room_card_accounts a
  left join lateral (
    select 'mahjong'::text as game, r.code from mj_players mp join mj_rooms r on r.id = mp.room_id
      where mp.user_id = a.user_id and r.status = 'playing'
    union all
    select 'thirteen'::text, r.code from th_players tp join th_rooms r on r.id = tp.room_id
      where tp.user_id = a.user_id and r.status = 'playing'
    union all
    select 'pickred'::text, r.code from pr_players pp join pr_rooms r on r.id = pp.room_id
      where pp.user_id = a.user_id and r.status = 'playing'
    union all
    select 'big2'::text, r.code from big2_players bp join big2_rooms r on r.id = bp.room_id
      where bp.user_id = a.user_id and r.status in ('playing', 'finished')
    limit 1
  ) p on true
$$;

-- ④ 收益：多一欄 big2（照抄 20261209_pickred_room_cards.sql）
create or replace function public.room_card_revenue_daily(p_skip uuid default null, p_skip_actor text default null)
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
           coalesce(-sum(delta) filter (where kind = 'charge' and game = 'pickred'), 0) as pickred,
           coalesce(-sum(delta) filter (where kind = 'charge' and game = 'big2'), 0) as big2,
           coalesce(-sum(delta) filter (where kind = 'charge'), 0) as charge
      from room_card_ledger
     where (p_skip is null or user_id <> p_skip) and (p_skip_actor is null or actor <> p_skip_actor)
     group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('day', to_char(day, 'YYYY-MM-DD'), 'topup', topup, 'reclaim', reclaim,
           'mahjong', mahjong, 'thirteen', thirteen, 'pickred', pickred, 'big2', big2, 'charge', charge) order by day), '[]'::jsonb)
    from d
$$;
comment on function public.room_card_revenue_daily(uuid, text) is 'room_card_revenue:20261208 pickred:20261209 big2:20261214';

commit;
