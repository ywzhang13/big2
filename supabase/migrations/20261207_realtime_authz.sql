-- Supabase 方案 B：Realtime 授權（2026-12-07）——只加一條「收」的規則
--
-- 做法：伺服器確認身份後簽一張短效通行票（JWT，claim 是 rt_topics：可以收的頻道名陣列），
--   前端用 private 頻道訂閱；Realtime 拿票去跑 realtime.messages 的 RLS，頻道名在票上才收得到。
--
-- 新增：
--   ① policy "rt_read_ticket_topics"：realtime.messages，SELECT，只給 authenticated；
--      只看 broadcast，而且 realtime.topic() 要在票的 rt_topics 裡。規則只比對字串，不查表、不加函式。
--
-- 刻意不做：
--   ・不建 INSERT 規則：前端本來就不發送，沒有 INSERT 規則就代表任何人（有票也一樣）都送不出私人頻道的訊息。
--     伺服器用 secret／service_role 走 REST 送，不受 RLS 影響。
--   ・不寫 alter table realtime.messages enable row level security：Supabase 已經開了，寫了會因為權限不足讓整份失敗。
--
-- 影響：只多一條讀取規則。公開頻道（沒加 private）不看這張表，現在的網站完全不受影響；
--   要等後台關掉「Allow public access to channels」之後，沒有票的人才會收不到。
--
-- 既有同名物件：這份建立的 policy 加上標記註解 'rt_authz:20261207'。
--   同名 policy 已經存在卻不是這份建的，就整份拒絕、什麼都不改；看到自己的標記就略過（可以重跑，不會重複建）。
-- 回滾見 20261207_realtime_authz_rollback.sql。
begin;

do $$
declare
  v_marker constant text := 'rt_authz:20261207';
  v_tbl oid := to_regclass('realtime.messages');
  v_pol oid;
  r record;
begin
  if v_tbl is null then
    raise exception '拒絕套用：找不到 realtime.messages（這個專案的 Realtime 授權還沒啟用？）';
  end if;

  select oid into v_pol from pg_policy where polrelid = v_tbl and polname = 'rt_read_ticket_topics';
  if v_pol is not null then
    if obj_description(v_pol, 'pg_policy') is distinct from v_marker then
      raise exception '拒絕套用：realtime.messages 已經有 rt_read_ticket_topics，而且不是這份 migration 建的；請先確認它的用途';
    end if;
    raise notice '已經套用過（看到標記 %），這次不重複建立', v_marker;
    return;
  end if;

  create policy "rt_read_ticket_topics" on realtime.messages
    for select to authenticated
    using (
      extension = 'broadcast'
      and realtime.topic() = any (coalesce(array(select jsonb_array_elements_text(auth.jwt() -> 'rt_topics')), '{}'))
    );
  execute format('comment on policy %I on realtime.messages is %L', 'rt_read_ticket_topics', v_marker);

  -- 列出 realtime.messages 上其他既有的 policy（不改它們，只提醒：其他寬鬆的規則會讓沒票的人也收得到）
  for r in select polname, polcmd from pg_policy where polrelid = v_tbl and polname <> 'rt_read_ticket_topics' loop
    raise notice '提醒：realtime.messages 另外還有 policy %（cmd=%），不是這份建的，沒有動', r.polname, r.polcmd;
  end loop;
end $$;

-- 自我檢查：規則要剛好一條、只給 authenticated、只管 SELECT、帶標記；不成立就丟錯，整份不生效
do $$
begin
  if not exists (
    select 1 from pg_policy p
    where p.polrelid = 'realtime.messages'::regclass and p.polname = 'rt_read_ticket_topics'
      and p.polcmd = 'r' and p.polpermissive
      and p.polroles = array['authenticated'::regrole::oid]
      and obj_description(p.oid, 'pg_policy') = 'rt_authz:20261207'
  ) then
    raise exception '自我檢查失敗：rt_read_ticket_topics 的內容不對（應該是 SELECT、authenticated、帶標記）';
  end if;
end $$;

commit;
