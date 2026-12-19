-- 回滾 20261218_lobby_k1.sql：刪掉 is_public（四張房間表）、avatar_url（mj_players、th_players、pr_players；big2_players 的不是這份加的，不動）、
-- mj_spectate_respond_capped。舊函式 mj_spectate_respond 和 mj_spectate 的資料都不動，已同意的觀戰照常有效。
-- 先退程式（K2～K5 會讀寫這些欄位、呼叫新函式）再跑這份。刪欄位會丟掉公開設定和座位頭像，不影響牌局。
-- 新函式或七個欄位有不是這份建的（沒有 lobby:20261218 標註）就整份拒絕；物件不存在則什麼都不做（可以重跑）。
begin;

do $$
begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'mj_spectate_respond_capped'
             and obj_description(oid, 'pg_proc') is distinct from 'lobby:20261218') then
    raise exception '拒絕回滾：mj_spectate_respond_capped 不是 20261218_lobby_k1.sql 建的，不刪';
  end if;
  -- 欄位歸屬：只刪標註 'lobby:20261218' 的欄位；有同名欄位卻不是這份加的，就整份拒絕、什麼都不刪
  if exists (select 1 from pg_attribute a
             join (values ('mj_rooms', 'is_public'), ('th_rooms', 'is_public'), ('big2_rooms', 'is_public'), ('pr_rooms', 'is_public'),
                          ('mj_players', 'avatar_url'), ('th_players', 'avatar_url'), ('pr_players', 'avatar_url')) v(t, c)
               on a.attrelid = to_regclass('public.' || v.t) and a.attname = v.c and not a.attisdropped
             where col_description(a.attrelid, a.attnum) is distinct from 'lobby:20261218') then
    raise exception '拒絕回滾：is_public／avatar_url 有不是 20261218_lobby_k1.sql 加的同名欄位，不刪';
  end if;
end $$;

drop function if exists public.mj_spectate_respond_capped(text, text, uuid, boolean, int, int, timestamptz);

alter table public.mj_players drop column if exists avatar_url;
alter table public.th_players drop column if exists avatar_url;
alter table public.pr_players drop column if exists avatar_url;

alter table public.mj_rooms drop column if exists is_public;
alter table public.th_rooms drop column if exists is_public;
alter table public.big2_rooms drop column if exists is_public;
alter table public.pr_rooms drop column if exists is_public;

commit;
