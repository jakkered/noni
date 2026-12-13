-- 278: deleting an account erases the person's data, and a company's last
-- admin can hand it over in the app (App Review Guideline 5.1.1(v)).
--
-- 1. erase_personal_data(p_user) deletes, outright, every row that is about
--    the person: legal name, date of birth and address (creator_legal), the
--    resume and handles (creator_profiles), linked social profiles, bank
--    setup, setup progress, warmups, projects, reminders, streaks, push
--    tokens, notifications, mutes, blocks they made or received, chat
--    memberships and read marks, every message they wrote (creator threads,
--    manager chats, marketplace threads, the Noni chat), their own 1:1
--    creator thread and their direct message chats.
--    Each delete runs on its own: a table that is not there is skipped, and
--    a row another record still needs (a foreign key) is left and named in
--    the log instead of failing the whole deletion.
--    Kept, because the law or the other side needs them: signed agreements
--    and terms acceptances (contract records), the wallet and its ledger and
--    payouts (money records), and the company's posts and submissions.
-- 2. prepare_account_deletion (migration 126) now calls it first and also
--    blanks the Upload-Post profile name and time zone on the profile. The
--    rest is unchanged: memberships end, the profile becomes a blank
--    "Deleted user", and the edge function deletes the sign-in (hard when
--    nothing points at the profile any more, soft otherwise).
-- 3. hand_over_company(company, from, to): the leaving admin makes another
--    active manager of the company its admin with full permissions. The
--    profile role follows through the company_members_sync_profile trigger.
-- 4. close_company_listings(company): when the last admin leaves and no
--    manager is left, the company's open and paused marketplace listings
--    close so no creator applies to a company nobody runs.
-- 3 and 4 are for the delete-account edge function only (service role).

create or replace function public.erase_rows(p_table text, p_where text, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if to_regclass('public.' || p_table) is null then
    return;
  end if;
  begin
    execute format('delete from public.%I where %s', p_table, p_where) using p_user;
  exception
    when foreign_key_violation then
      raise warning 'erase_personal_data: % kept (%), still referenced', p_table, p_where;
    when undefined_column then
      raise warning 'erase_personal_data: % has no column for (%)', p_table, p_where;
  end;
end;
$$;

revoke all on function public.erase_rows(text, text, uuid) from public, anon, authenticated;

create or replace function public.erase_personal_data(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Messages first: they hang off chats and threads below.
  perform public.erase_rows('manager_messages', 'author_id = $1', p_user);
  perform public.erase_rows('messages', 'author_id = $1 or creator_id = $1', p_user);
  perform public.erase_rows('marketplace_messages', 'sender_id = $1', p_user);
  perform public.erase_rows('noni_messages', 'creator_id = $1', p_user);
  perform public.erase_rows('manager_chats', 'kind = ''dm'' and (user_a = $1 or user_b = $1)', p_user);
  perform public.erase_rows('manager_chat_members', 'profile_id = $1', p_user);
  perform public.erase_rows('manager_chat_reads', 'profile_id = $1', p_user);
  perform public.erase_rows('message_reads', 'profile_id = $1 or creator_id = $1', p_user);
  perform public.erase_rows('chat_mutes', 'profile_id = $1 or creator_id = $1', p_user);

  -- Who they are.
  perform public.erase_rows('creator_legal', 'user_id = $1', p_user);
  perform public.erase_rows('creator_profiles', 'user_id = $1', p_user);
  perform public.erase_rows('creator_social_profiles', 'creator_id = $1', p_user);
  perform public.erase_rows('creator_bank_setup', 'creator_id = $1', p_user);
  perform public.erase_rows('creator_setup_progress', 'creator_id = $1', p_user);
  perform public.erase_rows('creator_warmups', 'creator_id = $1', p_user);
  perform public.erase_rows('creator_projects', 'creator_id = $1', p_user);
  perform public.erase_rows('creator_reminders', 'creator_id = $1', p_user);
  perform public.erase_rows('creator_streaks', 'creator_id = $1', p_user);

  -- Their devices and settings.
  perform public.erase_rows('push_tokens', 'profile_id = $1', p_user);
  perform public.erase_rows('notifications', 'profile_id = $1', p_user);
  perform public.erase_rows('user_blocks', 'blocker_id = $1 or blocked_user_id = $1', p_user);
end;
$$;

revoke all on function public.erase_personal_data(uuid) from public, anon, authenticated;

create or replace function public.prepare_account_deletion(p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  fk record;
  v_blocked boolean := false;
  v_found boolean;
begin
  perform public.erase_personal_data(p_user);

  update public.company_members
     set removed_at = coalesce(removed_at, now())
   where profile_id = p_user;

  update public.profiles
     set full_name = 'Deleted user',
         phone = null,
         avatar_path = null,
         expo_push_token = null,
         birthday = null,
         bio_facts = '{}'::jsonb,
         onboarding_answers = '{}'::jsonb,
         notification_prefs = '{}'::jsonb,
         credential_line = null,
         upload_post_profile = null,
         timezone = null,
         available = false
   where id = p_user;

  -- Single-column FKs in public that point at profiles(id) or auth.users(id)
  -- and do not cascade or set null on their own.
  for fk in
    select c.conrelid::regclass as tbl,
           a.attname as col,
           a.attnotnull as notnull
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_namespace n on n.oid = (select relnamespace from pg_class where oid = c.conrelid)
     where c.contype = 'f'
       and array_length(c.conkey, 1) = 1
       and n.nspname = 'public'
       and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
       and c.confdeltype in ('a', 'r')
  loop
    if fk.notnull then
      execute format('select exists (select 1 from %s where %I = $1)', fk.tbl, fk.col)
        into v_found using p_user;
      if v_found then
        v_blocked := true;
      end if;
    end if;
  end loop;

  if v_blocked then
    return false;
  end if;

  for fk in
    select c.conrelid::regclass as tbl,
           a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_namespace n on n.oid = (select relnamespace from pg_class where oid = c.conrelid)
     where c.contype = 'f'
       and array_length(c.conkey, 1) = 1
       and n.nspname = 'public'
       and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
       and c.confdeltype in ('a', 'r')
       and not a.attnotnull
  loop
    execute format('update %s set %I = null where %I = $1', fk.tbl, fk.col, fk.col) using p_user;
  end loop;

  return true;
end;
$$;

revoke all on function public.prepare_account_deletion(uuid) from public, anon, authenticated;

create or replace function public.hand_over_company(p_company uuid, p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.company_members
    where company_id = p_company and profile_id = p_from and role = 'company_admin' and removed_at is null
  ) then
    raise exception 'not the admin' using errcode = '42501';
  end if;
  update public.company_members
     set role = 'company_admin',
         permissions = public.full_member_permissions()
   where company_id = p_company and profile_id = p_to and removed_at is null
     and role = 'campaign_manager';
  if not found then
    raise exception 'not a manager of this company' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.hand_over_company(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.hand_over_company(uuid, uuid, uuid) to service_role;

create or replace function public.close_company_listings(p_company uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.marketplace_listings
     set status = 'closed'
   where company_id = p_company and status in ('open', 'paused');
$$;

revoke all on function public.close_company_listings(uuid) from public, anon, authenticated;
grant execute on function public.close_company_listings(uuid) to service_role;

grant execute on function public.prepare_account_deletion(uuid) to service_role;
