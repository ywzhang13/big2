-- 大老二發牌改成一個交易做完（決策 129，老柯 2026-12-13）。
-- 原本是程式先分四次寫四家手牌、最後才把房間改成 playing：最後一家連點兩次（或同時送出兩次），兩個請求會各發一副牌、互相蓋掉。
-- 現在先鎖住房間那一列，版本和狀態還是呼叫端讀到的才發；四家手牌、房間狀態、總分一起寫，要嘛全部成功、要嘛都不變。
--
--   big2_deal(房間, 讀到的 row_version, 允許的狀態 jsonb 陣列, 手牌 { 玩家 id: [13 張] }, 先出的座位, 總分) → bigint
--     發了牌 → 寫入後的 row_version；房間不在、版本或狀態變了 → null，什麼都不改
--     總分 null＝不動原本的 scores（第一局）。手牌和房裡的四個座位對不上 → 丟錯誤，整個還原
--
-- 只新增函式，不動資料表和現有資料。權限：只有 service_role（伺服器路由）能執行。
-- 套用順序：20261213_big2_base_score.sql → 這一份 → 推程式。和 base_score 互不相依，但這一份一定要在推程式之前（新程式沒有這個函式就開不了局）；舊程式不呼叫它，先套沒有影響。
-- 回滾：20261213_big2_deal_rollback.sql（先退程式）。
begin;

create or replace function public.big2_deal(p_room_id uuid, p_row_version bigint, p_statuses jsonb, p_hands jsonb, p_starter int, p_scores jsonb)
returns bigint
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_room big2_rooms%rowtype;
  v_n int;
  v_version bigint;
begin
  select * into v_room from big2_rooms where id = p_room_id for update;
  if not found or v_room.row_version <> p_row_version or not (p_statuses ? v_room.status) then
    return null;
  end if;
  update big2_players
     set hand = p_hands -> player_id, card_count = 13, is_finished = false, finish_order = null
   where room_id = p_room_id and p_hands ? player_id;
  get diagnostics v_n = row_count;
  if v_n <> 4 then
    raise exception '發牌對不上座位：寫了 % 家', v_n;
  end if;
  update big2_rooms
     set status = 'playing', current_turn = p_starter, round_starter = p_starter, last_play = null, pass_count = 0,
         ready_players = '[]'::jsonb, start_confirm = null, last_start_confirm = null, scores = coalesce(p_scores, scores)
   where id = p_room_id
   returning row_version into v_version;
  return v_version;
end $$;

comment on function public.big2_deal(uuid, bigint, jsonb, jsonb, int, jsonb) is 'big2_deal:20261213';
revoke all on function public.big2_deal(uuid, bigint, jsonb, jsonb, int, jsonb) from public, anon, authenticated;
grant execute on function public.big2_deal(uuid, bigint, jsonb, jsonb, int, jsonb) to service_role;

commit;
