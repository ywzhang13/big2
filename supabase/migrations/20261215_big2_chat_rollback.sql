-- 回滾 20261215_big2_chat.sql（老柯 2026-12-15）：兩個函式換回 20261209_pickred_rooms.sql 的原文（程式直接從原檔擷取）。
-- 順序：先把程式退回不含大老二聊天的版本。回滾後大老二不能再寫聊天，留下的大老二聊天紀錄由下一則別款的聊天當成孤兒清掉。可以重複跑。
begin;

do $$
declare
  f regprocedure;
begin
  if to_regclass('public.big2_rooms') is null or to_regclass('public.pr_rooms') is null then
    raise exception '拒絕回滾：找不到 big2_rooms 或 pr_rooms（要先套 20261209_pickred_rooms）';
  end if;
  -- 只認得這兩個版本：函式被別份更新檔改過就停，不要蓋掉
  foreach f in array array['public.mj_chat_lock_room(text)', 'public.mj_chat_append(text, jsonb, int, timestamptz)']::regprocedure[] loop
    if coalesce(obj_description(f, 'pg_proc'), '') not in
       ('mj_chat_history:20261113 thirteen:20261117 pickred:20261209', 'mj_chat_history:20261113 thirteen:20261117 pickred:20261209 big2:20261215') then
      raise exception '拒絕回滾：% 不是預期的版本', f;
    end if;
  end loop;
end $$;

create or replace function public.mj_chat_lock_room(p_room text)
returns boolean
language plpgsql
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('mj_chat:' || p_room, 0));
  perform 1 from mj_rooms r where r.id::text = p_room for share;
  if found then
    return true;
  end if;
  perform 1 from th_rooms r where r.id::text = p_room for share;  -- 十三支房間
  if found then
    return true;
  end if;
  perform 1 from pr_rooms r where r.id::text = p_room for share;  -- 撿紅點房間
  return found;
end
$$;
comment on function public.mj_chat_lock_room(text) is 'mj_chat_history:20261113 thirteen:20261117 pickred:20261209';

create or replace function public.mj_chat_append(p_room text, p_msg jsonb, p_keep int, p_now timestamptz default now())
returns boolean
language plpgsql
set search_path = public
as $$
begin
  if not mj_chat_lock_room(p_room) then
    return false; -- 房間已經關了：不寫
  end if;
  insert into mj_chat_messages (room_id, msg, created_at) values (p_room, p_msg, p_now);
  -- 只留這房最近 p_keep 則（已經拿到這房的鎖，不會和同房的另一則交錯）
  delete from mj_chat_messages
  where room_id = p_room
    and seq <= (select seq from mj_chat_messages where room_id = p_room order by seq desc offset p_keep limit 1);
  -- 保底：房間已經不在的聊天（關房時漏刪的）；還開著的房（麻將、十三支或撿紅點）一律不動
  delete from mj_chat_messages m where m.room_id <> p_room
    and not exists (select 1 from mj_rooms r where r.id::text = m.room_id)
    and not exists (select 1 from th_rooms r where r.id::text = m.room_id)
    and not exists (select 1 from pr_rooms r where r.id::text = m.room_id);
  return true;
end
$$;
comment on function public.mj_chat_append(text, jsonb, int, timestamptz) is 'mj_chat_history:20261113 thirteen:20261117 pickred:20261209';

commit;
