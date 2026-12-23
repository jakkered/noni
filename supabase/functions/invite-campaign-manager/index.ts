// Role-aware company invites.
//
// company_admin invites: platform admin only, sent when a company is
// provisioned from /ops on noni-web. The email routes to web onboarding at
// usenoni.app; signing in with Google on the invited email makes the account
// that company's single admin.
//
// campaign_manager invites: sent by the company admin or the platform admin,
// never by a campaign manager. The email routes to the web invite page (TestFlight until the App Store listing is live);
// signing in with Google on the invited email creates the manager with the
// preset permission toggles from the invite (all off unless the admin chose
// otherwise).
//
// creator invites: sent by the company admin from the web dashboard, or by
// a campaign manager. The email routes to the web invite page (TestFlight until the App Store listing is live); signing in with Google on the
// invited email creates the creator on the inviting company.
//
// Existing accounts accept from https://www.usenoni.app/invite/[token] while
// signed in, which adds a membership (or the second role on the seat they
// already hold) and moves them into the invited company. A creator who
// already has the app also gets a push, and the app shows a sheet to accept
// (migration 175: my_pending_invites, answer_my_invite).

import type { SupabaseClient, User } from 'npm:@supabase/supabase-js@2';
import { expoSend } from '../_shared/push.ts';
import { adminClient, handleCors, jsonResponse } from '../_shared/wp8.ts';
import { sendEmail } from '../_shared/email.ts';
import { inviteEmail } from '../_shared/inviteEmail.ts';
import { creatorInviteBlock, gateAudience } from '../_shared/plan.ts';

const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PERMISSION_KEYS = [
  'invite_members',
  'edit_account_template',
  'manage_brand',
  'manage_features',
  'manage_billing',
  'manage_publish_time',
] as const;

type InviteRole = 'company_admin' | 'campaign_manager' | 'creator';

type InviteRow = {
  id: string;
  company_id: string;
  email: string;
  role: InviteRole;
  permissions: Record<string, boolean>;
  token: string;
  invited_by: string | null;
  accepted_at: string | null;
  expires_at: string;
  created_at: string;
  invited_name?: string | null;
};

type Body = {
  action?: 'invite' | 'resend' | 'accept' | 'join_link';
  /** join_link: the company's group link code (usenoni.app/j/<code>). */
  code?: string;
  company_id?: string;
  email?: string;
  /** Invitee's name, used only to address the invite email. */
  name?: string;
  role?: InviteRole;
  permissions?: Record<string, boolean>;
  invite_id?: string;
  token?: string;
};

function sanitizePermissions(input: Record<string, boolean> | undefined): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!input) return out;
  for (const key of PERMISSION_KEYS) {
    if (input[key] === true) out[key] = true;
  }
  return out;
}

/* A campaign manager invites creators only. Inviting campaign managers is
   for admins. (The company toggle for this is gone, owner 2026-12-07.) */
function managerMayInvite(role: InviteRole | undefined): boolean {
  return role === 'creator';
}

async function sendInviteEmail(
  email: string,
  companyName: string,
  role: InviteRole,
  token: string,
  inviteeName?: string,
  inviterName?: string | null,
  reminder = false,
): Promise<void> {
  const { subject, content } = inviteEmail({
    email,
    companyName,
    role,
    token,
    inviteeName,
    inviterName,
    reminder,
  });
  await sendEmail({ to: email, subject, content });
}

/** The inviter's name for the email, when they are a person at the company
    (not Noni ops provisioning a company). */
async function inviterName(admin: SupabaseClient, userId: string): Promise<string | null> {
  const { data } = await admin
    .from('profiles')
    .select('full_name, role')
    .eq('id', userId)
    .maybeSingle();
  if (!data || data.role === 'admin') return null;
  const name = typeof data.full_name === 'string' ? data.full_name.trim() : '';
  return name || null;
}

async function companyName(
  admin: SupabaseClient,
  companyId: string,
): Promise<string | null> {
  const { data } = await admin
    .from('companies')
    .select('name')
    .eq('id', companyId)
    .maybeSingle();
  return data?.name ?? null;
}

async function activeMembership(
  admin: SupabaseClient,
  profileId: string,
  companyId: string,
): Promise<{ role: string } | null> {
  if (!companyId) return null;
  const { data } = await admin
    .from('company_members')
    .select('role')
    .eq('company_id', companyId)
    .eq('profile_id', profileId)
    .is('removed_at', null)
    .maybeSingle();
  return data ? { role: data.role as string } : null;
}

async function userIdForEmail(email: string): Promise<string | null> {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const url = `${Deno.env.get('SUPABASE_URL')}/auth/v1/admin/users?filter=${encodeURIComponent(email)}&per_page=50`;
  const res = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`auth admin users ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { users?: { id: string; email?: string }[] };
  return json.users?.find((u) => (u.email ?? '').toLowerCase() === email)?.id ?? null;
}

/* A creator invite to someone already on Noni: a push to their phone. The app
   shows the accept sheet when it opens (components/shared/InviteSheet). No
   row in the notifications feed: they are not in this company yet, so a feed
   row could not open it. Never fails the invite. */
async function pushCreatorInvite(
  admin: SupabaseClient,
  userId: string | null,
  companyId: string,
  company: string,
): Promise<void> {
  if (!userId) return;
  try {
    const { data } = await admin.from('profiles').select('expo_push_token').eq('id', userId).maybeSingle();
    const to = typeof data?.expo_push_token === 'string' ? data.expo_push_token.trim() : '';
    if (!to) return;
    const line = `You've been invited to join ${company}'s UGC Campaign!`;
    await expoSend(admin, [{ to, title: line, body: line, sound: 'default', data: { event: 'creator_invite', invite_company_id: companyId } }]);
  } catch (e) {
    console.error('creator invite push failed', e);
  }
}

/* A company has one admin: a seated one, or an unexpired admin invite still
   out. Accepting an invite passes its own id so it does not block itself. */
async function companyHasAdmin(
  admin: SupabaseClient,
  companyId: string,
  exceptInviteId?: string,
): Promise<boolean> {
  const { data: existing } = await admin
    .from('company_roster')
    .select('id')
    .eq('company_id', companyId)
    .eq('member_role', 'company_admin')
    .limit(1)
    .maybeSingle();
  if (existing) return true;
  let pendingQuery = admin
    .from('company_invites')
    .select('id')
    .eq('company_id', companyId)
    .eq('role', 'company_admin')
    .is('accepted_at', null)
    .gt('expires_at', new Date().toISOString());
  if (exceptInviteId) pendingQuery = pendingQuery.neq('id', exceptInviteId);
  const { data: pending } = await pendingQuery.limit(1);
  return (pending ?? []).length > 0;
}

async function handleInvite(
  admin: SupabaseClient,
  user: User,
  body: Body,
): Promise<Response> {
  const email = (body.email ?? '').trim().toLowerCase();
  const role: InviteRole =
    body.role === 'company_admin' || body.role === 'creator'
      ? body.role
      : 'campaign_manager';
  if (!body.company_id || !EMAIL_RE.test(email)) {
    return jsonResponse({ error: 'expected { company_id, email }' }, 400);
  }
  const name = await companyName(admin, body.company_id);
  if (!name) return jsonResponse({ error: 'company not found' }, 404);

  if (role === 'company_admin' && (await companyHasAdmin(admin, body.company_id))) {
    return jsonResponse({ error: 'this company already has an admin or a pending admin invite' }, 400);
  }

  // Someone already here can still be invited into the role they do not hold
  // yet: a manager as a creator, or a creator as a manager
  // (apply_invite_membership adds the second role to the same seat).
  const existingUserId = await userIdForEmail(email);
  if (existingUserId) {
    const { data: seat } = await admin
      .from('company_members')
      .select('role, can_create')
      .eq('company_id', body.company_id)
      .eq('profile_id', existingUserId)
      .is('removed_at', null)
      .maybeSingle();
    const manages = seat?.role === 'campaign_manager' || seat?.role === 'company_admin';
    const covered = !seat
      ? false
      : role === 'creator'
        ? seat.role === 'creator' || seat.can_create === true
        : role === 'campaign_manager'
          ? manages
          : seat.role === 'company_admin';
    if (covered) {
      return jsonResponse({
        error: role === 'creator' ? 'this person already creates for this company' : 'this person already manages this company',
      }, 400);
    }
  }

  /* Paywall and creator cap (noni-web creatorInviteBlock): creators need an
     operable plan with room under its cap. Managers and admins do not count. */
  if (role === 'creator') {
    const block = await creatorInviteBlock(
      admin,
      body.company_id,
      await gateAudience(admin, user.id, body.company_id),
    );
    if (block) return jsonResponse({ error: block.error, upgrade: true }, 402);
  }

  const { data: invite, error } = await admin
    .from('company_invites')
    .insert({
      company_id: body.company_id,
      email,
      role,
      permissions: role === 'campaign_manager' ? sanitizePermissions(body.permissions) : {},
      invited_by: user.id,
      invited_name: typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : null,
    })
    .select('*')
    .single();
  if (error) throw error;

  await sendInviteEmail(
    email,
    name,
    role,
    (invite as InviteRow).token,
    body.name,
    await inviterName(admin, user.id),
  );
  if (role === 'creator') await pushCreatorInvite(admin, existingUserId, body.company_id, name);
  return jsonResponse({ invite });
}

async function handleResend(
  admin: SupabaseClient,
  user: User,
  body: Body,
): Promise<Response> {
  if (!body.invite_id) {
    return jsonResponse({ error: 'expected { invite_id }' }, 400);
  }
  const { data: existing } = await admin
    .from('company_invites')
    .select('*')
    .eq('id', body.invite_id)
    .maybeSingle();
  if (!existing) return jsonResponse({ error: 'invite not found' }, 404);
  if ((existing as InviteRow).accepted_at) {
    return jsonResponse({ error: 'invite already accepted' }, 400);
  }
  /* Resending an expired creator invite revives a seat, so it passes the
     same cap check as a new invite. Unexpired invites already count. */
  const prior = existing as InviteRow;
  if (prior.role === 'creator' && new Date(prior.expires_at).getTime() <= Date.now()) {
    const block = await creatorInviteBlock(
      admin,
      prior.company_id,
      await gateAudience(admin, user.id, prior.company_id),
    );
    if (block) return jsonResponse({ error: block.error, upgrade: true }, 402);
  }

  const { data: invite, error } = await admin
    .from('company_invites')
    .update({ expires_at: new Date(Date.now() + INVITE_TTL_MS).toISOString() })
    .eq('id', body.invite_id)
    .select('*')
    .single();
  if (error) throw error;

  const row = invite as InviteRow;
  const name = await companyName(admin, row.company_id);
  await sendInviteEmail(
    row.email,
    name ?? 'a company',
    row.role,
    row.token,
    row.invited_name?.trim() || undefined,
    await inviterName(admin, user.id),
    true,
  );
  if (row.role === 'creator') {
    await pushCreatorInvite(admin, await userIdForEmail(row.email.toLowerCase()), row.company_id, name ?? 'a company');
  }
  return jsonResponse({ invite });
}

async function handleAccept(
  admin: SupabaseClient,
  user: User,
  body: Body,
): Promise<Response> {
  if (!body.token) return jsonResponse({ error: 'expected { token }' }, 400);

  const { data: invite } = await admin
    .from('company_invites')
    .select('*')
    .eq('token', body.token)
    .maybeSingle();
  if (!invite) return jsonResponse({ error: 'invite not found' }, 404);

  const row = invite as InviteRow;
  if (row.accepted_at) {
    return jsonResponse({ error: 'invite already accepted' }, 400);
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return jsonResponse({ error: 'invite expired' }, 400);
  }
  if ((user.email ?? '').toLowerCase() !== row.email.toLowerCase()) {
    return jsonResponse(
      { error: 'sign in with the email address the invite was sent to' },
      403,
    );
  }
  if (row.role === 'company_admin' && (await companyHasAdmin(admin, row.company_id, row.id))) {
    return jsonResponse({ error: 'this company already has an admin' }, 400);
  }

  const { data: profile } = await admin
    .from('profiles')
    .select('id, role, onboarded')
    .eq('id', user.id)
    .maybeSingle();
  /* The platform admin may join a company too: apply_invite_membership
     keeps profiles.role as 'admin' and adds the membership beside it. */
  if (!profile) {
    const fullName = (user.user_metadata?.full_name as string | undefined) ?? null;
    const { error } = await admin.from('profiles').insert({
      id: user.id,
      active_company_id: row.company_id,
      role: row.role,
      full_name: fullName,
      onboarded: false,
    });
    if (error) throw error;
  }

  const { data: applied, error: applyError } = await admin.rpc('apply_invite_membership', {
    p_profile_id: user.id,
    p_invite_id: row.id,
  });
  if (applyError) throw applyError;
  if (applied !== true) {
    return jsonResponse({ error: 'invite could not be applied' }, 400);
  }

  return jsonResponse({
    ok: true,
    company_id: row.company_id,
    role: row.role,
    onboarded: profile?.onboarded ?? false,
  });
}

/* Most people one group link may add in an hour. A link pasted somewhere
   public cannot fill the company's creator seats with junk. */
const LINK_JOINS_PER_HOUR = 60;

/* Someone opened a company's group link (usenoni.app/j/<code>) and typed
   their name and email. No account needed: the code is the credential. It
   makes a normal creator invite (via_link), so they join without applying,
   and returns its token for the page's Open Noni step (noni://join/<token>,
   claim_link_invite). A second visit with the same email reuses the invite. */
async function handleJoinLink(admin: SupabaseClient, body: Body): Promise<Response> {
  const code = (body.code ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
  const email = (body.email ?? '').trim().toLowerCase();
  const name = (body.name ?? '').trim().slice(0, 120);
  if (!code || !name || !EMAIL_RE.test(email)) {
    return jsonResponse({ error: 'expected { code, name, email }' }, 400);
  }
  const { data: company } = await admin
    .from('companies')
    .select('id, name')
    .eq('creator_link_code', code)
    .maybeSingle();
  if (!company) return jsonResponse({ error: 'link_closed' }, 404);
  const companyId = company.id as string;
  const companyName = company.name as string;

  const existingUserId = await userIdForEmail(email);
  if (existingUserId) {
    const { data: seat } = await admin
      .from('company_members')
      .select('role, can_create')
      .eq('company_id', companyId)
      .eq('profile_id', existingUserId)
      .is('removed_at', null)
      .maybeSingle();
    if (seat && (seat.role === 'creator' || seat.can_create === true)) {
      return jsonResponse({ joined: true, company_name: companyName });
    }
  }

  const { data: open } = await admin
    .from('company_invites')
    .select('id, token')
    .eq('company_id', companyId)
    .eq('role', 'creator')
    .ilike('email', email)
    .is('accepted_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (open) {
    await admin
      .from('company_invites')
      .update({ invited_name: name, expires_at: new Date(Date.now() + INVITE_TTL_MS).toISOString() })
      .eq('id', open.id);
    return jsonResponse({ token: open.token, company_name: companyName });
  }

  const { count } = await admin
    .from('company_invites')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .eq('via_link', true)
    .gt('created_at', new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if ((count ?? 0) >= LINK_JOINS_PER_HOUR) return jsonResponse({ error: 'busy' }, 429);

  /* Same paywall and creator cap as an emailed invite. */
  const block = await creatorInviteBlock(admin, companyId, 'manager');
  if (block) return jsonResponse({ error: 'link_closed' }, 402);

  const { data: invite, error } = await admin
    .from('company_invites')
    .insert({ company_id: companyId, email, role: 'creator', permissions: {}, invited_by: null, invited_name: name, via_link: true })
    .select('*')
    .single();
  if (error) throw error;
  const row = invite as InviteRow;

  /* The same email an emailed invite gets: the TestFlight steps, for when
     they leave the page. Never fails the join. */
  try {
    await sendInviteEmail(email, companyName, 'creator', row.token, name, null);
  } catch (e) {
    console.error('link join email failed', e);
  }
  await pushCreatorInvite(admin, existingUserId, companyId, companyName);
  return jsonResponse({ token: row.token, company_name: companyName });
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  try {
    const admin = adminClient();

    const peek = (await req.clone().json().catch(() => null)) as Body | null;
    if (peek?.action === 'join_link') return await handleJoinLink(admin, peek);

    // Auth by JWT directly: accept must work for users whose profile does not
    // exist yet, which the shared authenticate() helper rejects.
    const authHeader = req.headers.get('Authorization') ?? '';
    const { data } = await admin.auth.getUser(authHeader.replace('Bearer ', ''));
    const user = data?.user;
    if (!user) return jsonResponse({ error: 'unauthorized' }, 401);

    const body = (await req.json().catch(() => null)) as Body | null;
    const action = body?.action;
    if (action !== 'invite' && action !== 'resend' && action !== 'accept') {
      return jsonResponse({ error: 'expected { action }' }, 400);
    }

    if (action === 'accept') return await handleAccept(admin, user, body ?? {});

    // Platform admin invites anywhere (any role). Company admins invite
    // campaign managers and creators into a company they administer. Campaign
    // managers invite creators only.
    const { data: callerProfile } = await admin
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    const platformAdmin = callerProfile?.role === 'admin';
    if (!platformAdmin) {
      if (body?.role === 'company_admin') {
        return jsonResponse({ error: 'only Noni ops can invite a company admin' }, 403);
      }
      let companyId = body?.company_id ?? '';
      let inviteRole: InviteRole | undefined = body?.role;
      if (action === 'resend') {
        const { data: target } = await admin
          .from('company_invites')
          .select('company_id, role')
          .eq('id', body?.invite_id ?? '')
          .maybeSingle();
        if (!target) return jsonResponse({ error: 'forbidden' }, 403);
        companyId = target.company_id as string;
        inviteRole = target.role as InviteRole | undefined;
      }
      const membership = await activeMembership(admin, user.id, companyId);
      const allowed =
        membership?.role === 'company_admin' ||
        (membership?.role === 'campaign_manager' &&
          managerMayInvite(inviteRole));
      if (!allowed) return jsonResponse({ error: 'forbidden' }, 403);
    }

    if (action === 'invite') return await handleInvite(admin, user, body ?? {});
    return await handleResend(admin, user, body ?? {});
  } catch (e) {
    console.error('invite-campaign-manager failed', e);
    /* Database errors are plain objects, not Error instances. */
    const message =
      e instanceof Error
        ? e.message
        : typeof (e as { message?: unknown })?.message === 'string'
          ? (e as { message: string }).message
          : 'unknown';
    console.error('invite-campaign-manager failed', e);
    return jsonResponse({ error: message }, 500);
  }
});
