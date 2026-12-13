-- App Store review accounts: one company admin and one creator in a demo
-- company ("Noni Demo"), with posts in every state, chats and notifications,
-- plus a second open campaign ("Noni Demo Cafe") so Market is not empty.
-- See README.md next to this file. Remove all of it with clear.sql.
--
-- Run (passwords never live in this file):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
--     -v admin_password='...' -v creator_password='...' \
--     -f scripts/app-review-demo/seed.sql
-- In the Supabase SQL editor, replace :'admin_password' and
-- :'creator_password' below with quoted passwords before running.
--
-- Safe to run again: every row has a fixed id and is inserted with
-- ON CONFLICT DO NOTHING. A rerun only resets the two passwords.
--
-- Safe by construction (same approach as scripts/mock-inkbound/seed.sql):
--   triggers are off while seeding   -> no agreement or admin emails, no pushes,
--                                       no demo auto accept, no invite joins
--   posts have no provider_post_id   -> poll-metrics never reads them
--   no publish_at on approved posts  -> publish-due never tries to post them
--   wallet payout_ready = false      -> payouts never pay
--   the creator is in company_unpaid_creators -> every post pays 0, so the
--                                       budget gate never blocks a submit
--   no push tokens                   -> no reminder pushes
--   terms_acceptances is left empty  -> reviewers see and accept the Noni
--                                       Terms sheet once (App Review 1.2)
-- With triggers off, foreign keys are not checked either: the inserts below
-- are ordered by hand and the guards at the top refuse a half match.

begin;

-- Passwords from psql variables, kept only for this transaction. length() so
-- the password itself is never echoed.
select
  length(set_config('app_review.admin_password', :'admin_password', true)) > 0 as admin_password_set,
  length(set_config('app_review.creator_password', :'creator_password', true)) > 0 as creator_password_set;

set local session_replication_role = replica;

do $$
declare
  -- Companies ---------------------------------------------------------------
  c_demo     constant uuid := 'a99e0000-0000-4000-8000-000000000001'; -- Noni Demo (managed by the admin)
  c_cafe     constant uuid := 'a99e0000-0000-4000-8000-000000000002'; -- Noni Demo Cafe (second Market listing, settings.demo)
  -- People (u_admin < u_creator, as a dm chat needs user_a < user_b) --------
  u_admin    constant uuid := 'a99e0000-0000-4000-8000-00000000a001';
  u_creator  constant uuid := 'a99e0000-0000-4000-8000-00000000c001';
  i_admin    constant uuid := 'a99e0000-0000-4000-8000-00000000a002'; -- auth.identities
  i_creator  constant uuid := 'a99e0000-0000-4000-8000-00000000c002';
  e_admin    constant text := 'review-admin@usenoni.app';
  e_creator  constant text := 'review-creator@usenoni.app';
  n_admin    constant text := 'Sam Carter';
  n_creator  constant text := 'Alex Rivera';
  -- Campaign listings and the creator's paperwork ----------------------------
  l_demo     constant uuid := 'a99e0000-0000-4000-8000-000000001001';
  l_cafe     constant uuid := 'a99e0000-0000-4000-8000-000000001002';
  app_id     constant uuid := 'a99e0000-0000-4000-8000-000000002001';
  agr_id     constant uuid := 'a99e0000-0000-4000-8000-000000002002';
  acct_id    constant uuid := 'a99e0000-0000-4000-8000-000000002003';
  wallet_id  constant uuid := 'a99e0000-0000-4000-8000-000000002004';
  unpaid_id  constant uuid := 'a99e0000-0000-4000-8000-000000002005';
  -- Content ------------------------------------------------------------------
  camp_id    constant uuid := 'a99e0000-0000-4000-8000-000000003001';
  lb1        constant text := 'app-review-demo-1';
  lb2        constant text := 'app-review-demo-2';
  lb3        constant text := 'app-review-demo-3';
  lb4        constant text := 'app-review-demo-4';
  lb5        constant text := 'app-review-demo-5';
  b1         constant uuid := 'a99e0000-0000-4000-8000-000000004001';
  b2         constant uuid := 'a99e0000-0000-4000-8000-000000004002';
  b3         constant uuid := 'a99e0000-0000-4000-8000-000000004003';
  b4         constant uuid := 'a99e0000-0000-4000-8000-000000004004';
  b5         constant uuid := 'a99e0000-0000-4000-8000-000000004005';
  a1         constant uuid := 'a99e0000-0000-4000-8000-000000005001'; -- assigned, today
  a2         constant uuid := 'a99e0000-0000-4000-8000-000000005002'; -- assigned, tomorrow
  a3         constant uuid := 'a99e0000-0000-4000-8000-000000005003'; -- submitted, waiting for review
  a4         constant uuid := 'a99e0000-0000-4000-8000-000000005004'; -- approved slideshow
  a5         constant uuid := 'a99e0000-0000-4000-8000-000000005005'; -- posted, with views
  s3         constant uuid := 'a99e0000-0000-4000-8000-000000006001'; -- submission for a3
  s4         constant uuid := 'a99e0000-0000-4000-8000-000000006002'; -- submission for a4
  s5         constant uuid := 'a99e0000-0000-4000-8000-000000006003'; -- submission for a5
  p_tt       constant uuid := 'a99e0000-0000-4000-8000-000000007001';
  p_ig       constant uuid := 'a99e0000-0000-4000-8000-000000007002';
  r4         constant uuid := 'a99e0000-0000-4000-8000-000000008001';
  r5         constant uuid := 'a99e0000-0000-4000-8000-000000008002';
  -- Chats --------------------------------------------------------------------
  ch_general constant uuid := 'a99e0000-0000-4000-8000-000000009001';
  ch_news    constant uuid := 'a99e0000-0000-4000-8000-000000009002';
  ch_dm      constant uuid := 'a99e0000-0000-4000-8000-000000009003';
  ch_cafe_g  constant uuid := 'a99e0000-0000-4000-8000-000000009011';
  ch_cafe_n  constant uuid := 'a99e0000-0000-4000-8000-000000009012';
  -- Media: files the owner uploads to the "videos" bucket (README.md)
  m_video    constant text := 'a99e0000-0000-4000-8000-000000000001/app-review-demo/demo-video.mp4';
  m_slide1   constant text := 'a99e0000-0000-4000-8000-000000000001/app-review-demo/demo-slide-1.jpg';
  m_slide2   constant text := 'a99e0000-0000-4000-8000-000000000001/app-review-demo/demo-slide-2.jpg';
  m_slide3   constant text := 'a99e0000-0000-4000-8000-000000000001/app-review-demo/demo-slide-3.jpg';

  pw_admin   text := current_setting('app_review.admin_password', true);
  pw_creator text := current_setting('app_review.creator_password', true);
  joined     timestamptz := now() - interval '30 days';
  posted     timestamptz := now() - interval '4 days';
  v_listing  public.marketplace_listings;
  v_body     text;
  v_terms    jsonb;
  v_rates    jsonb;
  v_general  uuid;
  v_news     uuid;
  v_dm       uuid;
begin
  -- Guards ------------------------------------------------------------------
  if coalesce(length(pw_admin), 0) < 8 or coalesce(length(pw_creator), 0) < 8 then
    raise exception 'Pass admin_password and creator_password, 8 characters or more.';
  end if;
  if exists (select 1 from auth.users where lower(email) = e_admin and id <> u_admin)
     or exists (select 1 from auth.users where lower(email) = e_creator and id <> u_creator) then
    raise exception 'A review email already belongs to another account. Delete that account first.';
  end if;
  if exists (select 1 from public.companies
             where (slug = 'app-review-noni-demo' and id <> c_demo)
                or (slug = 'app-review-noni-demo-cafe' and id <> c_cafe)) then
    raise exception 'A company already uses an app-review-noni-demo slug.';
  end if;

  -- 1. Logins (auth.users + auth.identities) ---------------------------------
  -- GoTrue scans the token columns as strings: they must be '' and not NULL.
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change_token_current,
    email_change, phone_change, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', u_admin, 'authenticated', 'authenticated', e_admin,
      extensions.crypt(pw_admin, extensions.gen_salt('bf')), joined,
      '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('full_name', n_admin),
      joined, joined, '', '', '', '', '', '', '', ''),
    ('00000000-0000-0000-0000-000000000000', u_creator, 'authenticated', 'authenticated', e_creator,
      extensions.crypt(pw_creator, extensions.gen_salt('bf')), joined,
      '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('full_name', n_creator),
      joined, joined, '', '', '', '', '', '', '', '')
  on conflict (id) do update
    set encrypted_password = excluded.encrypted_password,
        email_confirmed_at = coalesce(auth.users.email_confirmed_at, excluded.email_confirmed_at),
        updated_at = now();

  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values
    (i_admin, u_admin::text, u_admin,
      jsonb_build_object('sub', u_admin::text, 'email', e_admin, 'email_verified', true, 'phone_verified', false),
      'email', joined, joined, joined),
    (i_creator, u_creator::text, u_creator,
      jsonb_build_object('sub', u_creator::text, 'email', e_creator, 'email_verified', true, 'phone_verified', false),
      'email', joined, joined, joined)
  on conflict do nothing;

  -- 2. Companies, and what their insert triggers would have made ------------
  -- Noni Demo is NOT settings.demo: a demo company accepts every application
  -- and approves every account by itself (migration 189), so a real creator
  -- who applied to its open listing would be pulled into it. The Cafe is
  -- settings.demo like the companies 189 made: nobody manages it.
  insert into public.companies (id, name, slug, settings, does_ugc, onboarded_at, created_at)
  values
    (c_demo, 'Noni Demo', 'app-review-noni-demo',
      jsonb_build_object('timezone', 'America/New_York', 'app_review_demo', true), true, joined, joined),
    (c_cafe, 'Noni Demo Cafe', 'app-review-noni-demo-cafe',
      jsonb_build_object('demo', true, 'timezone', 'America/New_York', 'app_review_demo', true), true, joined, joined)
  on conflict do nothing;

  -- companies_seed_post_types
  perform public.seed_company_post_types(c_demo);
  perform public.seed_company_post_types(c_cafe);

  -- companies_create_general_chat and companies_create_announcements_chat
  insert into public.manager_chats (id, company_id, kind, name, all_creators, is_general, created_at)
  values (ch_general, c_demo, 'channel', 'general', true, true, joined),
         (ch_cafe_g, c_cafe, 'channel', 'general', true, true, joined)
  on conflict do nothing;
  insert into public.manager_chats (id, company_id, kind, name, all_creators, is_announcements, created_at)
  values (ch_news, c_demo, 'channel', 'announcements', true, true, joined),
         (ch_cafe_n, c_cafe, 'channel', 'announcements', true, true, joined)
  on conflict do nothing;
  select id into v_general from public.manager_chats where company_id = c_demo and is_general;
  select id into v_news from public.manager_chats where company_id = c_demo and is_announcements;

  -- 3. Profiles and memberships ---------------------------------------------
  insert into public.profiles (id, active_company_id, role, full_name, onboarded, can_create, timezone,
    onboarding_answers, created_at)
  values
    (u_admin, c_demo, 'company_admin', n_admin, true, false, 'America/New_York',
      jsonb_build_object('manager_setup_complete_companies', jsonb_build_object(c_demo::text, true)),
      joined),
    (u_creator, c_demo, 'creator', n_creator, true, true, 'America/New_York',
      jsonb_build_object(
        'profile_confirmed', true,
        'creator_intro_seen', true,
        'creator_ready_seen', true,
        'warmup_tutorial_seen', true,
        'setup_complete_companies', jsonb_build_object(c_demo::text, true),
        'creator_accounts_made', jsonb_build_object(c_demo::text, true),
        'creator_accounts_warmed', jsonb_build_object(c_demo::text, true)),
      joined)
  on conflict (id) do nothing;
  update public.profiles set birthday = date '1998-04-12' where id = u_creator and birthday is null;

  -- Not added to all_company_managers: the admin manages Noni Demo only.
  insert into public.company_members (company_id, profile_id, role, permissions, can_create, created_at, last_active_at)
  values
    (c_demo, u_admin, 'company_admin', public.full_member_permissions(), false, joined, now()),
    (c_demo, u_creator, 'creator', public.default_member_permissions(), true, joined + interval '1 day', now())
  on conflict (company_id, profile_id) do nothing;

  -- 4. Creator profile, legal details, accounts, wallet -----------------------
  insert into public.creator_profiles (user_id, tiktok, instagram, birth_year, experience, niches, country,
    bio, listed, created_at, updated_at)
  values (u_creator, 'noni_review_demo', 'noni_review_demo', 1998, 'some', array['education', 'lifestyle'],
    'US', 'Student. I post about study habits.', false, joined, joined)
  on conflict (user_id) do nothing;

  insert into public.creator_legal (user_id, legal_first_name, legal_last_name, date_of_birth, country,
    address_line1, city, region, postal_code, attested_at, completed_at, created_at, updated_at)
  values (u_creator, 'Alex', 'Rivera', date '1998-04-12', 'US', '100 Demo Street', 'New York', 'NY', '10001',
    joined, joined, joined, joined)
  on conflict (user_id) do nothing;

  insert into public.creator_accounts (id, company_id, creator_id, status, tiktok_handle, instagram_handle,
    decided_by, decided_at, decision, created_at, updated_at)
  values (acct_id, c_demo, u_creator, 'approved', 'noni_review_demo', 'noni_review_demo',
    u_admin, joined + interval '2 days', '{"by":"app_review_demo"}'::jsonb, joined + interval '1 day', joined + interval '2 days')
  on conflict do nothing;

  insert into public.creator_wallets (id, company_id, creator_id, available_cents, pending_cents, payout_ready, payout_rail)
  values (wallet_id, c_demo, u_creator, 0, 0, false, 'none')
  on conflict do nothing;

  -- Every post this creator makes pays 0 (migration 238): no money moves and
  -- the budget gate lets a reviewer submit a post.
  insert into public.company_unpaid_creators (id, company_id, creator_id, full_name, created_at)
  values (unpaid_id, c_demo, u_creator, n_creator, joined)
  on conflict do nothing;

  -- 5. Campaign listings (Market) --------------------------------------------
  insert into public.marketplace_listings (id, company_id, status, title, tagline, about, requirements,
    niches, platforms, posts_per_week, posts_per_day_min, posts_per_day_max, start_days, brand_color,
    created_by, opened_at, created_at, updated_at)
  values
    (l_demo, c_demo, 'open', 'Study creators', 'Short videos about planning your week.',
      'A sample company that shows how a Noni campaign works.', '18 or older, with TikTok or Instagram.',
      array['education', 'lifestyle'], array['tiktok', 'instagram'], 7, 1, 2, 2, '#6D4AE0',
      u_admin, joined, joined, joined),
    (l_cafe, c_cafe, 'open', 'Coffee creators', 'Short videos about your morning coffee.',
      'A sample company that shows how a Noni campaign works.', '18 or older, with TikTok or Instagram.',
      array['food', 'lifestyle'], array['tiktok', 'instagram'], 7, 1, 2, 2, '#B45309',
      null, now() - interval '3 days', joined, joined)
  on conflict do nothing;

  -- The standard agreement text, as migration 189 writes it for a new listing.
  for v_listing in select * from public.marketplace_listings where id in (l_demo, l_cafe) loop
    if length(trim(v_listing.contract_body)) < 40 then
      update public.marketplace_listings
        set contract_body = public.listing_contract(v_listing, c.name)
        from public.companies c
        where c.id = v_listing.company_id and marketplace_listings.id = v_listing.id;
    end if;
  end loop;

  -- 6. The creator applied, was accepted and signed ---------------------------
  select * into v_listing from public.marketplace_listings where id = l_demo;
  v_body := public.creator_contract(v_listing, u_creator);
  v_terms := public.listing_pay_terms(v_listing);

  insert into public.marketplace_applications (id, listing_id, company_id, creator_id, origin, status, note,
    contract_title, contract_body, contract_version, contract_sha256, pay_terms,
    apply_signed_name, apply_signed_at, signed_name, signed_at,
    decided_by, decided_at, start_date, created_at, updated_at)
  values (app_id, l_demo, c_demo, u_creator, 'applied', 'accepted', 'I post study tips every week.',
    v_listing.contract_title, v_body, v_listing.contract_version,
    encode(sha256(convert_to(v_body, 'UTF8')), 'hex'), v_terms,
    n_creator, joined, n_creator, joined,
    u_admin, joined + interval '20 hours', (joined + interval '2 days')::date, joined - interval '1 day', joined + interval '20 hours')
  on conflict do nothing;

  -- What the marketplace_applications_archive trigger writes on signing.
  insert into public.signed_agreements (id, application_id, listing_id, company_id, creator_id, company_name,
    creator_name, campaign_title, contract_title, contract_body, contract_version, contract_sha256, pay_terms,
    signed_name, signed_at, company_signed_by, company_signed_name, company_signed_at, start_date, created_at)
  select agr_id, a.id, a.listing_id, a.company_id, a.creator_id, 'Noni Demo', n_creator, v_listing.title,
    a.contract_title, a.contract_body, a.contract_version, a.contract_sha256, a.pay_terms,
    a.signed_name, a.signed_at, u_admin, n_admin, a.decided_at, a.start_date, a.signed_at
  from public.marketplace_applications a
  where a.id = app_id
  on conflict do nothing;

  -- Pay numbers stamped on a sent post (stamp_assignment_terms): all 0 here.
  v_rates := public.assignment_pay_rates(c_demo, u_creator);

  -- 7. Library briefs ---------------------------------------------------------
  insert into public.library_briefs (id, company_id, kind, type, title, notes, link, created_by,
    audio, clips, g, lt, caption, tags, created_at, updated_at)
  values
    (lb1, c_demo, 'Guided', 'Talking Head', 'Plan your week in one minute', 'Film at your desk. Say each line to camera.', null, u_admin,
      '{"mode":"creator","track":null}'::jsonb,
      '[{"id":"lb1c1","text":"I plan my whole week in one minute.","onScreen":"Plan your week in one minute","cta":false,"green":false,"gs":null,"doc":null},
        {"id":"lb1c2","text":"I type everything I need to get done.","onScreen":"Type it all in","cta":false,"green":false,"gs":null,"doc":null},
        {"id":"lb1c3","text":"Noni Demo sorts it into days for me.","onScreen":"Sorted by day","cta":false,"green":false,"gs":null,"doc":null},
        {"id":"lb1c4","text":"Noni Demo is linked in my bio.","onScreen":"Link in bio","cta":true,"green":false,"gs":null,"doc":null}]'::jsonb,
      null, null, 'How I plan my week', array['planning', 'study'], joined + interval '3 days', joined + interval '3 days'),
    (lb2, c_demo, 'Guided', 'Talking Head', 'Three study habits that stuck', 'Natural light. One take per line is fine.', null, u_admin,
      '{"mode":"creator","track":null}'::jsonb,
      '[{"id":"lb2c1","text":"Three study habits that actually stuck.","onScreen":"3 study habits that stuck","cta":false,"green":false,"gs":null,"doc":null},
        {"id":"lb2c2","text":"One. Same desk, same time, every day.","onScreen":"Same desk, same time","cta":false,"green":false,"gs":null,"doc":null},
        {"id":"lb2c3","text":"Two. My phone stays in another room.","onScreen":"Phone in another room","cta":false,"green":false,"gs":null,"doc":null},
        {"id":"lb2c4","text":"Three. I plan tomorrow in Noni Demo before bed.","onScreen":"Plan tomorrow tonight","cta":true,"green":false,"gs":null,"doc":null}]'::jsonb,
      null, null, 'The only study habits I kept', array['studytips', 'study'], joined + interval '4 days', joined + interval '4 days'),
    (lb3, c_demo, 'Guided', 'Long Text', 'What I wish I knew first year', 'Film yourself at your desk. The text does the talking.', null, u_admin,
      '{"mode":"creator","track":null}'::jsonb, null, null,
      '{"title":"What I wish I knew first year","onScreen":"What I wish I knew in my first year\n1. Sleep beats cramming\n2. Ask for help early\n3. Plan the week on Sunday","notes":"Film yourself at your desk. The text does the talking.","doc":null}'::jsonb,
      'Three things I wish I knew', array['college', 'study'], joined + interval '5 days', joined + interval '5 days'),
    (lb4, c_demo, 'Outline', 'Slideshow', 'Five apps on my home screen', E'Slideshow on the five apps you open every day.\nCTA: Noni Demo is the one I open first.', null, u_admin,
      null, null, null, null, 'The five apps I use most', array['apps', 'productivity'], joined + interval '6 days', joined + interval '6 days'),
    (lb5, c_demo, 'Outline', 'Greenscreen', 'Reacting to my old planner', E'Green screen over a photo of an old paper planner.\nCTA: Now I plan in Noni Demo.', null, u_admin,
      null, null, null, null, 'My old planner was a mess', array['planning', 'studytok'], joined + interval '7 days', joined + interval '7 days')
  on conflict do nothing;

  -- The Guided briefs keep their editor state in g too (lib/brief-library.ts GuidedState).
  update public.library_briefs lb
    set g = jsonb_build_object(
      'title', lb.title, 'link', '', 'linkNotes', '', 'phrase', '', 'notes', lb.notes,
      'fullGreen', false, 'gs', null, 'caption', lb.caption, 'tags', to_jsonb(lb.tags),
      'clips', lb.clips, 'audio', lb.audio, 'filled', true)
    where lb.id in (lb1, lb2) and lb.g is null;

  -- 8. Campaign, briefs and posts ---------------------------------------------
  insert into public.campaigns (id, company_id, name, goal, starts_on, ends_on, status, published_at,
    video_target, slideshow_target, week_started_at, created_at)
  values (camp_id, c_demo, 'This week', 'App sign ups from students', current_date - 4, current_date + 2,
    'published', now() - interval '5 days', 4, 1, (current_date - 4)::timestamptz, now() - interval '6 days')
  on conflict do nothing;

  insert into public.briefs (id, company_id, created_by, title, format, caption, hashtags, created_at)
  values
    (b1, c_demo, u_admin, 'Plan your week in one minute', 'video', 'How I plan my week', array['planning', 'study'], now() - interval '1 day'),
    (b2, c_demo, u_admin, 'Reacting to my old planner', 'video', 'My old planner was a mess', array['planning', 'studytok'], now() - interval '1 day'),
    (b3, c_demo, u_admin, 'Three study habits that stuck', 'video', 'The only study habits I kept', array['studytips', 'study'], now() - interval '2 days'),
    (b4, c_demo, u_admin, 'Five apps on my home screen', 'photo_carousel', 'The five apps I use most', array['apps', 'productivity'], now() - interval '3 days'),
    (b5, c_demo, u_admin, 'What I wish I knew first year', 'video', 'Three things I wish I knew', array['college', 'study'], now() - interval '6 days')
  on conflict do nothing;

  insert into public.campaign_briefs (campaign_id, brief_id, company_id, position)
  values (camp_id, b1, c_demo, 0), (camp_id, b2, c_demo, 1), (camp_id, b3, c_demo, 2),
         (camp_id, b4, c_demo, 3), (camp_id, b5, c_demo, 4)
  on conflict do nothing;

  -- Assignments first (submissions point back at them), then submissions.
  insert into public.assignments (id, company_id, campaign_id, brief_id, library_brief_id, creator_id,
    scheduled_date, slot_index, status, caption, created_at)
  values
    (a1, c_demo, camp_id, b1, lb1, u_creator, current_date, 0, 'assigned', 'How I plan my week', now() - interval '1 day'),
    (a2, c_demo, camp_id, b2, lb5, u_creator, current_date + 1, 0, 'assigned', 'My old planner was a mess', now() - interval '1 day')
  on conflict do nothing;

  insert into public.assignments (id, company_id, campaign_id, brief_id, library_brief_id, creator_id,
    scheduled_date, post_day, slot_index, status, submission_id, caption, pay_terms, agreement_id, created_at)
  values
    (a3, c_demo, camp_id, b3, lb2, u_creator, current_date, current_date, 0, 'submitted', s3,
      'The only study habits I kept', v_rates, agr_id, now() - interval '2 days'),
    (a4, c_demo, camp_id, b4, lb4, u_creator, current_date - 1, current_date - 1, 0, 'approved', s4,
      'The five apps I use most', v_rates, agr_id, now() - interval '3 days')
  on conflict do nothing;
  update public.assignments set music_approved_at = now() - interval '20 hours', music_approved_by = u_admin
    where id = a4 and music_approved_at is null;

  insert into public.assignments (id, company_id, campaign_id, brief_id, library_brief_id, creator_id,
    scheduled_date, post_day, slot_index, status, submission_id, caption, pay_terms, agreement_id,
    publish_at, publish_claimed_at, metrics, storage_cleaned_at, created_at)
  values
    (a5, c_demo, camp_id, b5, lb3, u_creator, current_date - 4, current_date - 4, 0, 'posted', s5,
      'Three things I wish I knew', v_rates, agr_id, posted, posted,
      '{"views": 6300}'::jsonb, now(), now() - interval '6 days')
  on conflict do nothing;

  insert into public.submissions (id, assignment_id, creator_id, video_path, segment_paths, duration_seconds,
    version, render_status, slide_aspect, created_at)
  values
    (s3, a3, u_creator, m_video, array[m_video], 24, 1, 'ready', '9:16', now() - interval '3 hours'),
    (s4, a4, u_creator, m_slide1, array[m_slide1, m_slide2, m_slide3], null, 1, 'ready', '9:16', now() - interval '1 day'),
    (s5, a5, u_creator, m_video, array[m_video], 24, 1, 'ready', '9:16', posted - interval '6 hours')
  on conflict do nothing;

  insert into public.review_events (id, submission_id, author_id, action, note, created_at)
  values
    (r4, s4, u_admin, 'approved', null, now() - interval '20 hours'),
    (r5, s5, u_admin, 'approved', 'Good hook.', posted - interval '2 hours')
  on conflict do nothing;

  insert into public.posts (id, assignment_id, submission_id, platform, post_url, status, posted_at, metrics_checked_at)
  values
    (p_tt, a5, s5, 'tiktok', null, 'posted', posted, now() - interval '1 hour'),
    (p_ig, a5, s5, 'instagram', null, 'posted', posted, now() - interval '1 hour')
  on conflict do nothing;

  insert into public.post_metrics (id, post_id, views, likes, comments, shares, saves, fetched_at)
  select x.id::uuid, x.post_id, x.views, round(x.views * 0.08), round(x.views * 0.005),
    round(x.views * 0.01), round(x.views * 0.015), x.at
  from (values
    ('a99e0000-0000-4000-8000-000000007101', p_tt, 1200::bigint, posted + interval '1 day'),
    ('a99e0000-0000-4000-8000-000000007102', p_tt, 2900, posted + interval '2 days'),
    ('a99e0000-0000-4000-8000-000000007103', p_tt, 4100, posted + interval '3 days'),
    ('a99e0000-0000-4000-8000-000000007104', p_tt, 4800, now() - interval '1 hour'),
    ('a99e0000-0000-4000-8000-000000007105', p_ig, 380, posted + interval '1 day'),
    ('a99e0000-0000-4000-8000-000000007106', p_ig, 860, posted + interval '2 days'),
    ('a99e0000-0000-4000-8000-000000007107', p_ig, 1250, posted + interval '3 days'),
    ('a99e0000-0000-4000-8000-000000007108', p_ig, 1500, now() - interval '1 hour')
  ) as x(id, post_id, views, at)
  on conflict do nothing;

  -- 9. Chats ------------------------------------------------------------------
  insert into public.manager_chats (id, company_id, kind, user_a, user_b, created_by, created_at)
  values (ch_dm, c_demo, 'dm', least(u_admin, u_creator), greatest(u_admin, u_creator), u_admin, joined + interval '2 days')
  on conflict do nothing;
  select id into v_dm from public.manager_chats
    where company_id = c_demo and kind = 'dm' and user_a = least(u_admin, u_creator) and user_b = greatest(u_admin, u_creator);

  insert into public.manager_chat_members (chat_id, profile_id, added_at)
  values (v_general, u_admin, joined), (v_general, u_creator, joined + interval '1 day')
  on conflict do nothing;

  insert into public.manager_messages (id, company_id, chat_id, author_id, body, created_at)
  values
    ('a99e0000-0000-4000-8000-000000009101', c_demo, v_general, u_admin, 'Welcome, Alex. Posts for this week are up.', now() - interval '3 days'),
    ('a99e0000-0000-4000-8000-000000009102', c_demo, v_general, u_creator, 'Thanks. Starting today.', now() - interval '3 days' + interval '1 hour'),
    ('a99e0000-0000-4000-8000-000000009103', c_demo, v_general, u_admin, 'Two new briefs are ready.', now() - interval '1 day'),
    ('a99e0000-0000-4000-8000-000000009104', c_demo, v_news, u_admin, 'Post between 9am and 9pm your time.', now() - interval '2 days'),
    ('a99e0000-0000-4000-8000-000000009105', c_demo, v_dm, u_admin, 'Your slideshow is approved.', now() - interval '20 hours'),
    ('a99e0000-0000-4000-8000-000000009106', c_demo, v_dm, u_creator, 'Thanks. Sending the next video today.', now() - interval '19 hours'),
    ('a99e0000-0000-4000-8000-000000009107', c_demo, v_dm, u_admin, 'Got it. Reviewing now.', now() - interval '2 hours')
  on conflict do nothing;

  -- The creator's team thread (legacy messages table, read by lib/creator-inbox-api.ts).
  insert into public.messages (id, company_id, creator_id, author_id, body, created_at)
  values
    ('a99e0000-0000-4000-8000-000000009201', c_demo, u_creator, u_admin, 'Hi Alex. Message here any time.', joined + interval '2 days'),
    ('a99e0000-0000-4000-8000-000000009202', c_demo, u_creator, u_creator, 'Thanks, will do.', joined + interval '2 days 2 hours')
  on conflict do nothing;

  -- 10. Notifications ---------------------------------------------------------
  insert into public.notifications (id, company_id, profile_id, event, title, body, deep_link, data, read_at, created_at)
  values
    ('a99e0000-0000-4000-8000-000000009301', c_demo, u_admin, 'submitted', 'Alex Rivera sent a post',
      'Three study habits that stuck', 'noni://manager/' || c_demo || '/review/' || a3,
      jsonb_build_object('event', 'submitted', 'assignment_id', a3, 'creator_id', u_creator, 'app_review_demo', true),
      null, now() - interval '3 hours'),
    ('a99e0000-0000-4000-8000-000000009302', c_demo, u_admin, 'post_live', 'Alex Rivera posted',
      'What I wish I knew first year', 'noni://manager/' || c_demo || '/creator/' || u_creator,
      jsonb_build_object('event', 'post_live', 'assignment_id', a5, 'creator_id', u_creator, 'app_review_demo', true),
      posted + interval '1 hour', posted),
    ('a99e0000-0000-4000-8000-000000009303', c_demo, u_admin, 'signed', 'Alex Rivera signed the agreement',
      'Study creators', 'noni://manager/' || c_demo || '/creator/' || u_creator,
      jsonb_build_object('event', 'signed', 'creator_id', u_creator, 'app_review_demo', true),
      joined + interval '1 day', joined),
    ('a99e0000-0000-4000-8000-000000009304', c_demo, u_creator, 'approved', 'Your post is approved',
      'Five apps on my home screen', 'noni://creator/' || c_demo || '/assignment/' || a4,
      jsonb_build_object('event', 'approved', 'assignment_id', a4, 'app_review_demo', true),
      null, now() - interval '20 hours'),
    ('a99e0000-0000-4000-8000-000000009305', c_demo, u_creator, 'assigned', 'New post to make',
      'Plan your week in one minute', 'noni://creator/' || c_demo || '/assignment/' || a1,
      jsonb_build_object('event', 'assigned', 'assignment_id', a1, 'app_review_demo', true),
      null, now() - interval '1 day'),
    ('a99e0000-0000-4000-8000-000000009306', c_demo, u_creator, 'manager_message', 'Sam Carter',
      'Got it. Reviewing now.', 'noni://creator/' || c_demo || '/chat',
      jsonb_build_object('event', 'manager_message', 'chat_id', v_dm, 'app_review_demo', true),
      null, now() - interval '2 hours')
  on conflict do nothing;
end $$;

commit;
