-- 277: blocks are enforced on the server, and messages can be deleted (App
-- Review Guideline 1.2).
--
-- 1. blocked_either(a, b, company): true when a blocked b, b blocked a, or a
--    blocked b's company. user_blocks only lets a person read their own rows,
--    so the check runs as security definer.
-- 2. A trigger refuses a new message when a block stands between the sender
--    and the one person it goes to:
--      messages (creator 1:1 thread): a manager writing to a creator who
--        blocked them or the company.
--      manager_messages: a direct message (kind 'dm') between two people
--        when either blocked the other. Group chats are not refused: the
--        blocker's app hides the blocked person's lines and gets no push
--        (notify, _shared/push.ts blockerIds).
--      marketplace_messages: the company writing to a creator who blocked
--        the sender or the company, or a creator writing after a manager of
--        that company blocked them.
--    The error is 'blocked' (errcode P0001) so the app can say so.
-- 3. delete_message(kind, id): the author deletes their own message; a
--    manager of the company (or the platform admin) deletes any message in
--    the company, which is how reported content is removed. Rows are deleted
--    outright; reactions and reads go with them (on delete cascade), and
--    replies keep their text with the quote cleared (on delete set null).
--    Media files in storage are not touched here.

create or replace function public.blocked_either(p_a uuid, p_b uuid, p_b_company uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_blocks ub
    where (ub.blocker_id = p_a and (ub.blocked_user_id = p_b or (p_b_company is not null and ub.blocked_company_id = p_b_company)))
       or (ub.blocker_id = p_b and ub.blocked_user_id = p_a)
  )
$$;

revoke all on function public.blocked_either(uuid, uuid, uuid) from public, anon;
grant execute on function public.blocked_either(uuid, uuid, uuid) to authenticated, service_role;

-- 1:1 creator thread. The creator is the one person a manager's message goes to.
create or replace function public.refuse_blocked_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.author_id <> new.creator_id and public.blocked_either(new.creator_id, new.author_id, new.company_id) then
    raise exception 'blocked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_refuse_blocked on public.messages;
create trigger messages_refuse_blocked
  before insert on public.messages
  for each row execute function public.refuse_blocked_message();

-- Manager chats: direct messages only.
create or replace function public.refuse_blocked_manager_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_other uuid;
begin
  select case when c.user_a = new.author_id then c.user_b else c.user_a end
    into v_other
  from public.manager_chats c
  where c.id = new.chat_id and c.kind = 'dm';
  if v_other is not null and public.blocked_either(v_other, new.author_id, null) then
    raise exception 'blocked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists manager_messages_refuse_blocked on public.manager_messages;
create trigger manager_messages_refuse_blocked
  before insert on public.manager_messages
  for each row execute function public.refuse_blocked_manager_message();

-- Marketplace application threads: one creator, one company.
create or replace function public.refuse_blocked_marketplace_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_creator uuid;
begin
  select a.creator_id into v_creator from public.marketplace_applications a where a.id = new.application_id;
  if v_creator is null or new.sender_id is null then
    return new;
  end if;
  if new.from_company then
    if public.blocked_either(v_creator, new.sender_id, new.company_id) then
      raise exception 'blocked' using errcode = 'P0001';
    end if;
  elsif exists (
    select 1
    from public.user_blocks ub
    join public.company_members m
      on m.profile_id = ub.blocker_id and m.company_id = new.company_id and m.removed_at is null
     and m.role in ('company_admin', 'campaign_manager')
    where ub.blocked_user_id = new.sender_id
  ) then
    raise exception 'blocked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists marketplace_messages_refuse_blocked on public.marketplace_messages;
create trigger marketplace_messages_refuse_blocked
  before insert on public.marketplace_messages
  for each row execute function public.refuse_blocked_marketplace_message();

-- Delete a message: its author, or a manager of its company.
create or replace function public.delete_message(p_kind text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_company uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_kind = 'message' then
    select author_id, company_id into v_author, v_company from public.messages where id = p_id;
  elsif p_kind = 'manager_message' then
    select author_id, company_id into v_author, v_company from public.manager_messages where id = p_id;
  elsif p_kind = 'marketplace_message' then
    select sender_id, company_id into v_author, v_company from public.marketplace_messages where id = p_id;
  else
    raise exception 'unknown kind';
  end if;

  if v_company is null then
    return; -- already gone
  end if;
  if v_author is distinct from v_uid and not public.is_manager_of(v_company) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_kind = 'message' then
    delete from public.messages where id = p_id;
  elsif p_kind = 'manager_message' then
    delete from public.manager_messages where id = p_id;
  else
    delete from public.marketplace_messages where id = p_id;
  end if;

  -- A report on it is settled by the removal.
  update public.content_reports
     set status = 'actioned', resolved_at = now(), resolved_by = v_uid
   where target_id = p_id and status = 'open';
end;
$$;

revoke all on function public.delete_message(text, uuid) from public, anon;
grant execute on function public.delete_message(text, uuid) to authenticated;
