-- Group signups and live posts on the same New York calendar. Billing
-- amounts and the dates already supplied by Stripe stay untouched.
create or replace function public.company_posting_start(p_company uuid)
returns date
language sql stable security definer set search_path = public
as $$
  select min((p.posted_at at time zone 'America/New_York')::date)
  from public.posts p
  left join public.assignments a on a.id = p.assignment_id
  left join public.content_tasks t on t.id = p.task_id and p.assignment_id is null
  where coalesce(a.company_id, t.company_id) = p_company and p.status = 'posted';
$$;

-- The OAuth query returns the complete history. In particular the last
-- nonzero day can move backwards. The older webhook's partial history mode
-- preserves newer days and would leave yesterday's or today's count behind.
create or replace function public.replace_signup_snapshot(p_company uuid, p_project_ref text, p_rows jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform 1 from public.company_signup_sources
  where company_id = p_company and project_ref = p_project_ref and not sync_paused
  for update;
  if not found or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Invalid signup source or snapshot';
  end if;

  delete from public.signup_daily where company_id = p_company;
  insert into public.signup_daily (company_id, day, code, count)
  select p_company, d.day, d.code, d.count
  from jsonb_to_recordset(p_rows) as d(day date, code text, count int);

  perform public.refresh_signups(p_company, '2000-01-01');
  update public.company_signup_sources set last_event_at = now(), last_error = null
  where company_id = p_company;
end;
$$;
revoke all on function public.replace_signup_snapshot(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.replace_signup_snapshot(uuid, text, jsonb) to service_role;

-- A failed attempt used to look like a successful check. Keep the previous
-- reading and distinguish an unavailable post from a verified zero.
alter table public.posts add column if not exists metrics_failed_at timestamptz;

-- Give the poller the canonical link and the same company-scoped profile
-- used to publish. Shorten the interval for recent posts; bound retries for
-- posts that no longer return a reading.
drop function if exists public.posts_due_for_metrics(integer);
create function public.posts_due_for_metrics(p_limit integer)
returns table (id uuid, platform text, provider_post_id text, post_url text, upload_post_profile text)
language sql stable security definer set search_path = public
as $$
  select p.id, p.platform::text, p.provider_post_id::text, p.post_url, s.upload_post_profile
  from public.posts p
  left join public.assignments a on a.id = p.assignment_id
  left join public.creator_social_profiles s on s.company_id = a.company_id and s.creator_id = a.creator_id
  where p.status = 'posted' and p.provider_post_id is not null
    and (p.metrics_failed_at is null or p.metrics_failed_at < now() - interval '15 minutes'
         or p.metrics_failed_at < p.metrics_checked_at)
    and (p.metrics_checked_at is null or p.metrics_checked_at < now() -
         case when p.posted_at > now() - interval '7 days' then interval '10 minutes'
              else interval '55 minutes' end)
  order by greatest(p.metrics_checked_at, p.metrics_failed_at) asc nulls first, p.id
  limit greatest(p_limit, 0);
$$;
revoke all on function public.posts_due_for_metrics(integer) from public, anon, authenticated;
grant execute on function public.posts_due_for_metrics(integer) to service_role;
