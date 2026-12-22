-- 277: every push is followed to the phone, and a creator who never opens the
-- app is still reminded of setup (owner 2026-12-11: make sure every user is
-- getting notifications).
--
-- Expo answers a push twice: a ticket when it takes the push, and a receipt a
-- few minutes later, once Apple or Google has taken or refused it. Only the
-- ticket was read, so a push Apple refused (a phone that deleted the app, a
-- signing problem) failed in silence. Tickets are kept here until their
-- receipt is read; a failed one stays with its reason.

create table if not exists public.push_tickets (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  text,
  token      text not null,
  error      text,
  message    text,
  created_at timestamptz not null default now(),
  checked_at timestamptz
);

create index if not exists push_tickets_open_idx on public.push_tickets (created_at) where checked_at is null;

-- Read and written by the server only.
alter table public.push_tickets enable row level security;
revoke all on public.push_tickets from anon, authenticated;

-- Setup nudges go by the step the app reports (migration 225), so a creator
-- who joined a campaign and has not opened the app since had no step and was
-- told nothing. A signed creator with no accounts sent in, no warm up started
-- and no step on file is given the first one, due at once; the app corrects
-- it the next time it opens.
create or replace function public.seed_setup_progress()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.creator_setup_progress (creator_id, company_id, step, waiting, since)
  select m.profile_id, m.company_id, 'made', false, now() - interval '24 hours'
  from public.company_members m
  where m.removed_at is null
    and m.role = 'creator'
    and exists (
      select 1 from public.signed_agreements s
      where s.creator_id = m.profile_id and s.company_id = m.company_id and s.ended_at is null)
    and not exists (
      select 1 from public.creator_accounts a
      where a.creator_id = m.profile_id and a.company_id = m.company_id)
    and not exists (
      select 1 from public.creator_warmups w
      where w.creator_id = m.profile_id and w.company_id = m.company_id)
    and not exists (
      select 1 from public.creator_setup_progress p
      where p.creator_id = m.profile_id and p.company_id = m.company_id)
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.seed_setup_progress() from public, anon, authenticated;
grant execute on function public.seed_setup_progress() to service_role;
