-- Account totals belong to the company. Preserve billing, earnings and
-- historical rows. No changes to an invitation or task can move accounts.
drop trigger if exists attribution_links_refresh_signups on public.attribution_links;
drop function if exists public.attribution_links_refresh_signups();

create or replace function public.refresh_signups(p_company uuid, p_from date)
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.conversion_daily
  set new_accounts = 0
  where company_id = p_company and day >= p_from and new_accounts <> 0;

  insert into public.conversion_daily (company_id, creator_id, day, new_accounts, synced_at)
  select p_company, null, s.day, sum(s.count)::int, now()
  from public.signup_daily s
  where s.company_id = p_company and s.day >= p_from
  group by s.day
  on conflict (company_id, day, creator_id)
  do update set new_accounts = excluded.new_accounts, synced_at = excluded.synced_at;
end;
$$;

create or replace function public.replace_signup_snapshot(p_company uuid, p_project_ref text, p_rows jsonb)
returns void language plpgsql security definer set search_path = public
as $$
begin
  perform 1 from public.company_signup_sources
  where company_id = p_company and project_ref = p_project_ref and not sync_paused
  for update;
  if not found or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Invalid account source or snapshot';
  end if;

  -- Support older workers sending several buckets per day during rollout.
  -- Reject duplicate buckets or invalid counts before replacing history.
  if exists (
    select 1 from jsonb_to_recordset(p_rows) as d(day date, code text, count int)
    group by d.day, coalesce(d.code, '')
    having count(*) > 1 or d.day is null or bool_or(d.count is null or d.count <= 0)
  ) then
    raise exception 'Invalid daily account count';
  end if;
  delete from public.signup_daily where company_id = p_company;
  insert into public.signup_daily (company_id, day, count)
  select p_company, d.day, sum(d.count)::int
  from jsonb_to_recordset(p_rows) as d(day date, count int)
  group by d.day;

  perform public.refresh_signups(p_company, '2000-01-01');
  update public.company_signup_sources set last_event_at = now(), last_error = null
  where company_id = p_company;
end;
$$;

create or replace function public.record_signups(p_company uuid, p_rows jsonb, p_mode text)
returns int language plpgsql security definer set search_path = public
as $$
declare
  v_from date;
  v_to date;
  v_n int;
begin
  perform 1 from public.company_signup_sources
  where company_id = p_company and project_ref is null and not sync_paused
  for update;
  if not found or p_mode is null or p_mode not in ('history', 'events') then
    raise exception 'Invalid account source or mode';
  end if;

  select min(d.day), max(d.day), count(*) into v_from, v_to, v_n
  from jsonb_to_recordset(p_rows) as d(day date, count int)
  where d.count > 0 and d.day is not null;
  if v_n = 0 or v_n <> jsonb_array_length(p_rows) then
    raise exception 'Invalid account history';
  end if;
  if p_mode = 'history' then
    delete from public.signup_daily where company_id = p_company and day <= v_to;
    v_from := '2000-01-01';
  end if;

  insert into public.signup_daily (company_id, day, count)
  select p_company, d.day, sum(d.count)::int
  from jsonb_to_recordset(p_rows) as d(day date, count int)
  group by d.day
  on conflict (company_id, day, code)
  do update set count = public.signup_daily.count + excluded.count;

  update public.company_signup_sources set last_event_at = now() where company_id = p_company;
  perform public.refresh_signups(p_company, v_from);
  return v_n;
end;
$$;

revoke all on function public.refresh_signups(uuid, date), public.replace_signup_snapshot(uuid, text, jsonb),
  public.record_signups(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.refresh_signups(uuid, date), public.replace_signup_snapshot(uuid, text, jsonb),
  public.record_signups(uuid, jsonb, text) to service_role;
