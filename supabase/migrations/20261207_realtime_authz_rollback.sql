-- 回滾 20261207_realtime_authz.sql：刪掉 realtime.messages 的 rt_read_ticket_topics。不動其他 policy、資料表。
--
-- 注意：後台「Allow public access to channels」還關著的時候跑這份，所有 private 訂閱（新版程式）都會收不到。
--   退回順序：先請老闆把公開存取打開，再退程式，最後才需要跑這份（規格 ⑦：migration 本身通常不用退）。
--
-- 只刪有標記註解 'rt_authz:20261207' 的 policy。同名 policy 不是這份建的就整份拒絕；不存在則什麼都不做（可以重跑）。
begin;

do $$
declare
  v_marker constant text := 'rt_authz:20261207';
  v_tbl oid := to_regclass('realtime.messages');
  v_pol oid;
begin
  if v_tbl is null then
    raise notice '找不到 realtime.messages，沒有東西要刪';
    return;
  end if;
  select oid into v_pol from pg_policy where polrelid = v_tbl and polname = 'rt_read_ticket_topics';
  if v_pol is null then
    raise notice 'rt_read_ticket_topics 不存在，沒有東西要刪';
    return;
  end if;
  if obj_description(v_pol, 'pg_policy') is distinct from v_marker then
    raise exception '拒絕回滾：rt_read_ticket_topics 不是 20261207_realtime_authz.sql 建的，不刪';
  end if;
  drop policy "rt_read_ticket_topics" on realtime.messages;
end $$;

commit;
