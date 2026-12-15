-- 280: a creator signs the terms they were shown (owner, 2026-12-14).
--
-- Sebastian could not sign Inkbound AI's new agreement: "A newer agreement replaced this one", with no newer one.
-- Signing wrote the application's pay from the campaign as it stands, then refused when that was not the pay in the
-- agreement. 265 had moved the campaign's posting days straight in the table, which sends nobody a new agreement, so
-- every signature on one already waiting was refused. The pay now comes from the waiting agreement itself. A real
-- newer agreement still marks the old one superseded, and that one still cannot be signed.

create or replace function public.marketplace_applications_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_listing public.marketplace_listings;
  v_shown jsonb;
begin
  if tg_op = 'UPDATE' and old.signed_at is not null and new.signed_at is not distinct from old.signed_at then
    if new.contract_body is distinct from old.contract_body
       or new.contract_title is distinct from old.contract_title
       or new.contract_version is distinct from old.contract_version
       or new.contract_sha256 is distinct from old.contract_sha256
       or new.signed_name is distinct from old.signed_name
       or new.signature_svg is distinct from old.signature_svg
       or new.signed_ip is distinct from old.signed_ip
       or new.signed_user_agent is distinct from old.signed_user_agent
       or new.pay_terms is distinct from old.pay_terms then
      raise exception 'A signed agreement cannot be changed';
    end if;
    return new;
  end if;

  if new.contract_body is null then
    new.pay_terms := null;
  elsif tg_op = 'INSERT' or new.contract_body is distinct from old.contract_body or new.pay_terms is null then
    -- Signing a new agreement that was waiting: its own pay, as the creator read it.
    if tg_op = 'UPDATE' and new.signed_at is not null then
      select u.pay_terms into v_shown from public.agreement_updates u
        where u.application_id = new.id and u.status in ('pending', 'overdue')
          and u.contract_body = new.contract_body
        order by u.sent_at desc limit 1;
    end if;
    if v_shown is not null then
      new.pay_terms := v_shown;
    else
      select * into v_listing from public.marketplace_listings where id = new.listing_id;
      new.pay_terms := public.listing_pay_terms(v_listing);
    end if;
    new.contract_sha256 := encode(sha256(convert_to(new.contract_body, 'UTF8')), 'hex');
  end if;
  return new;
end;
$function$;
