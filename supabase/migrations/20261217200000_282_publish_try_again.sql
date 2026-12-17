-- 282: Try again on an approved post that did not go out.
--
-- A post that runs out of publish tries stays claimed with publish_error, and
-- nothing a manager could reach let go of it. schedule_assignment_publish
-- (called on approve, and now by Try again) starts the count over and gives it
-- a new time. A post being sent right now is left alone, so a tap can never
-- send it twice.
create or replace function public.schedule_assignment_publish(p_assignment_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_creator   uuid;
  v_company   uuid;
  v_scheduled date;
  v_existing  timestamptz;
  v_claimed   timestamptz;
  v_attempts  int;
  v_candidate timestamptz;
  v_day       date;
begin
  if not public.is_campaign_manager() then
    raise exception 'forbidden';
  end if;

  select creator_id, company_id, scheduled_date, publish_at, publish_claimed_at, publish_attempts
    into v_creator, v_company, v_scheduled, v_existing, v_claimed, v_attempts
  from public.assignments
  where id = p_assignment_id
    and company_id = public.current_company_id()
    and status = 'approved'
  for update;
  if not found then
    return null;
  end if;

  -- Claimed with tries left: it is on its way out this minute.
  if v_claimed is not null and coalesce(v_attempts, 0) < 3 then
    return v_existing;
  end if;

  if v_existing is not null and v_existing > now() then
    v_candidate := v_existing;
  else
    v_candidate := public.pick_assignment_publish_slot(p_assignment_id, v_company, v_creator, v_scheduled);
  end if;
  v_day := public.post_day_for_slot(v_candidate);

  update public.assignments
  set publish_at = v_candidate,
      publish_claimed_at = null,
      publish_attempts = 0,
      publish_error = null,
      post_day = coalesce(v_day, post_day),
      scheduled_date = coalesce(v_day, scheduled_date)
  where id = p_assignment_id
    and company_id = v_company;
  return v_candidate;
end;
$function$;
