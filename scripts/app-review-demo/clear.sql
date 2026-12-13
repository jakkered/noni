-- Removes everything seed.sql made: the two review logins, the two demo
-- companies and every row that hangs off them, including rows the app wrote
-- while reviewers used the accounts (reads, reactions, new posts, terms
-- acceptances, an application to another campaign). Nothing else is touched:
-- every delete is keyed to the fixed ids below, which only seed.sql uses.
-- Files in storage are not removed here (README.md says how).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/app-review-demo/clear.sql

begin;

-- Off for the public deletes: signed_agreements_lock would refuse them, and
-- removal triggers would send emails or end agreements on record.
set local session_replication_role = replica;

do $$
declare
  cs constant uuid[] := array[
    'a99e0000-0000-4000-8000-000000000001',  -- Noni Demo
    'a99e0000-0000-4000-8000-000000000002'   -- Noni Demo Cafe
  ]::uuid[];
  us constant uuid[] := array[
    'a99e0000-0000-4000-8000-00000000a001',  -- review-admin@usenoni.app
    'a99e0000-0000-4000-8000-00000000c001'   -- review-creator@usenoni.app
  ]::uuid[];
  r record;
begin
  -- A real person who joined a demo company while it was open keeps an
  -- account: point them at another company they are in, or none.
  update public.profiles p
    set active_company_id = (
      select m.company_id from public.company_members m
      where m.profile_id = p.id and m.removed_at is null and m.company_id <> all (cs)
      order by m.created_at limit 1)
    where p.active_company_id = any (cs) and p.id <> all (us);

  -- Rows with no company or person column of their own: delete them through
  -- their parents before the parents go.
  create temp table clear_assignments on commit drop as
    select id from public.assignments where company_id = any (cs) or creator_id = any (us);
  create temp table clear_submissions on commit drop as
    select id from public.submissions
    where creator_id = any (us) or assignment_id in (select id from clear_assignments);
  create temp table clear_posts on commit drop as
    select id from public.posts
    where assignment_id in (select id from clear_assignments)
       or submission_id in (select id from clear_submissions);

  delete from public.post_metrics where post_id in (select id from clear_posts);
  delete from public.posts where id in (select id from clear_posts);
  delete from public.review_events where submission_id in (select id from clear_submissions) or author_id = any (us);
  delete from public.submission_segments where submission_id in (select id from clear_submissions);
  update public.assignments set submission_id = null where id in (select id from clear_assignments);
  delete from public.submissions where id in (select id from clear_submissions);
  delete from public.manager_message_reactions
    where message_id in (select id from public.manager_messages where company_id = any (cs));
  delete from public.message_reactions
    where message_id in (select id from public.messages where company_id = any (cs));
  delete from public.manager_chat_members
    where chat_id in (select id from public.manager_chats where company_id = any (cs));
  delete from public.manager_chat_reads
    where chat_id in (select id from public.manager_chats where company_id = any (cs));

  -- Every other public row that names a demo company or a review login.
  for r in
    select c.table_name, c.column_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public'
      and c.data_type = 'uuid'
      and c.column_name in ('company_id', 'creator_id', 'profile_id', 'user_id', 'author_id', 'user_a', 'user_b')
      and c.table_name not in ('companies', 'profiles')
    order by c.table_name, c.column_name
  loop
    execute format('delete from public.%I where %I = any ($1)', r.table_name, r.column_name)
      using case when r.column_name = 'company_id' then cs else us end;
  end loop;

  delete from public.profiles where id = any (us);
  delete from public.companies where id = any (cs);
end $$;

-- Back on, so deleting the logins cascades to auth.identities, sessions and
-- refresh tokens.
set local session_replication_role = origin;

delete from auth.users
where id in ('a99e0000-0000-4000-8000-00000000a001', 'a99e0000-0000-4000-8000-00000000c001');

commit;
