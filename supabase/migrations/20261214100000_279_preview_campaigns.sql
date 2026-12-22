-- 279: preview campaigns for the TestFlight team.
--
-- Six tech campaigns sit beside Inkbound AI on the apply screen while Noni is
-- on TestFlight, so the team sees a full list. Nobody manages them and nobody
-- is ever accepted: an application stays "applied", so no agreement is formed
-- (a signature only becomes one on the company's yes, migration 242).
--
-- They are demo companies (settings.demo = true keeps them out of admin
-- emails, view flags and conversions) with settings.preview = true on top,
-- which turns the demo auto-accept off.
--
-- TAKE THEM OUT AT APP STORE LAUNCH:
--   delete from public.companies where settings ->> 'preview' = 'true';
-- or, to keep the applications on file, close them:
--   update public.marketplace_listings set status = 'closed'
--   where company_id in (select id from public.companies where settings ->> 'preview' = 'true');

create or replace function public.is_preview_company(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select c.settings ->> 'preview' = 'true' from public.companies c where c.id = p_company_id), false);
$$;

revoke all on function public.is_preview_company(uuid) from public, anon;
grant execute on function public.is_preview_company(uuid) to authenticated;

-- A demo campaign says yes on the spot; a preview campaign never answers.
create or replace function public.demo_accept_application()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_listing public.marketplace_listings;
  v_company public.companies;
  v_body text;
  v_in public.marketplace_applications;
begin
  if new.status <> 'applied' or not public.is_demo_company(new.company_id)
     or public.is_preview_company(new.company_id) then
    return null;
  end if;
  select * into v_listing from public.marketplace_listings where id = new.listing_id;
  select * into v_company from public.companies where id = new.company_id;
  if length(trim(coalesce(v_listing.contract_body, ''))) < 40 then
    return null;
  end if;

  v_in := public.accept_signed_application(new.id, null);
  if v_in.id is not null then
    perform public.marketplace_notify(
      new.company_id, array[new.creator_id], 'marketplace_accepted',
      v_company.name || ' accepted you!',
      'Time to start earning!',
      'noni://creator/' || new.company_id || '/market/' || v_listing.id,
      jsonb_build_object('listing_id', v_listing.id, 'application_id', new.id)
    );
    return null;
  end if;

  v_body := public.creator_contract(v_listing, new.creator_id);
  update public.marketplace_applications
    set status = 'offered', decided_at = now(),
        contract_title = v_listing.contract_title, contract_body = v_body,
        contract_version = v_listing.contract_version,
        contract_sha256 = encode(sha256(convert_to(v_body, 'UTF8')), 'hex'),
        signed_name = null, signed_at = null,
        updated_at = now()
    where id = new.id;
  perform public.marketplace_notify(
    new.company_id, array[new.creator_id], 'marketplace_accepted',
    v_company.name || ' accepted you!',
    'Sign your agreement, time to start earning!',
    'noni://creator/' || new.company_id || '/market/' || v_listing.id,
    jsonb_build_object('listing_id', v_listing.id, 'application_id', new.id)
  );
  return null;
end;
$$;

revoke all on function public.demo_accept_application() from public, anon, authenticated;

-- The six companies. Ids are the ones their logos already sit under in
-- company-logos (kept from migration 189).
do $$
declare
  r record;
  v_listing public.marketplace_listings;
begin
  for r in
    select * from (values
      ('577eb5da-d5d3-44b5-834d-dd26b93c539e'::uuid, 'lumen-notes', 'Lumen Notes', '#6D4AE0',
        'AI study app that turns lecture notes into flashcards',
        'Lumen Notes turns a photo of your notes into flashcards and practice tests.',
        'Students who post study, school or day in the life content.',
        array['education', 'tech']::text[], 2, 2, 500, 1),
      ('c496b00f-549c-492e-85b5-a84d0ad31435'::uuid, 'pocket-budget', 'Pocket Budget', '#2563EB',
        'Budgeting app that shows where your paycheck goes',
        'Pocket Budget sorts every purchase by itself and shows what is left to spend this week.',
        'Creators who talk about money, saving or life in your twenties.',
        array['finance', 'tech']::text[], 1, 2, 500, 2),
      ('67fa91e1-dced-41b7-91b9-be816c4f2cc2'::uuid, 'looplay', 'Looplay', '#9333EA',
        'Beat maker that builds a track from a hummed melody',
        'Looplay is a beat maker for your phone. Hum a melody and it builds the track around it.',
        'Musicians, singers and producers at any level.',
        array['music', 'tech']::text[], 1, 2, 750, 3),
      ('7a33651a-87d2-400e-8362-e2291a69cfbc'::uuid, 'stride-club', 'Stride Club', '#F97316',
        'Running app with a training plan that adapts to your week',
        'Stride Club builds a running plan around your week and changes it when you miss a day.',
        'Runners at any pace who film their runs, gym days or race prep.',
        array['fitness', 'tech']::text[], 1, 2, 500, 4),
      ('d1f83749-6c1f-4d2a-b14e-9fdd2b8459fb'::uuid, 'pantry-pal', 'Pantry Pal', '#16A34A',
        'AI that plans dinner from what is in your fridge',
        'Pantry Pal reads what is in your kitchen and gives you three dinners you can make tonight.',
        'People who cook at home and film it. No pro kitchen needed.',
        array['food', 'tech']::text[], 1, 2, 500, 6),
      ('be9379a9-cfeb-4806-9edf-069d9e4ee7c7'::uuid, 'driftwood', 'Driftwood', '#0D9488',
        'AI trip planner that books a weekend from one sentence',
        'Driftwood plans a full weekend trip from one sentence: where to stay, what to eat, what to skip.',
        'Creators who post travel, city guides or weekend trips.',
        array['travel', 'tech']::text[], 1, 1, 1000, 8)
    ) as t(id, slug, name, brand, tagline, about, requirements, niches, per_day_min, per_day_max, min_views, days_ago)
  loop
    if exists (select 1 from public.companies where id = r.id or slug = 'preview-' || r.slug) then
      continue;
    end if;
    insert into public.companies (id, name, slug, logo_path, settings, does_ugc, onboarded_at)
    values (r.id, r.name, 'preview-' || r.slug, r.id || '/logo-demo.png',
      jsonb_build_object('demo', true, 'preview', true,
        'overlay_theme', jsonb_build_object('color', r.brand, 'source', 'demo')),
      true, now());

    insert into public.marketplace_listings (
      company_id, status, title, tagline, about, requirements, niches, platforms,
      posts_per_week, posts_per_day_min, posts_per_day_max, min_views, brand_color, opened_at
    )
    values (
      r.id, 'open', r.name, r.tagline, r.about, r.requirements, r.niches, array['tiktok', 'instagram'],
      r.per_day_min * 7, r.per_day_min, r.per_day_max, r.min_views, r.brand,
      now() - make_interval(days => r.days_ago)
    )
    returning * into v_listing;
    update public.marketplace_listings
      set contract_body = public.listing_contract(v_listing, r.name)
      where id = v_listing.id;
  end loop;
end;
$$;
