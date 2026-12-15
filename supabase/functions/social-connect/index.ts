import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleCors, jsonResponse } from '../_shared/wp8.ts';

type Body = {
  action:
    | 'status'
    | 'status_all'
    | 'connect_url'
    | 'unlink'
    | 'disconnect'
    | 'team_status'
    | 'cleanup_profiles';
  creator_id?: string;
  /** Own accounts: the company they are for. Left out, it is the company the caller has open. */
  company_id?: string;
  /** connect_url and unlink: just this account. */
  platform?: string;
};

const ACTIONS: Body['action'][] = [
  'status',
  'status_all',
  'connect_url',
  'unlink',
  'disconnect',
  'team_status',
  'cleanup_profiles',
];

function uploadPostKey(): string {
  const key = Deno.env.get('UPLOAD_POST_API_KEY');
  if (!key) throw new Error('UPLOAD_POST_API_KEY missing');
  return key;
}

/** The name every profile had while one was kept per person. Still the name of the profiles made then. */
function legacyUsernameFor(userId: string): string {
  return `c_${userId.replaceAll('-', '').slice(0, 20)}`;
}

/** One profile per person and company (migration 228): creators link different accounts for each campaign. */
function profileUsernameFor(userId: string, companyId: string): string {
  return `c_${userId.replaceAll('-', '').slice(0, 12)}${companyId.replaceAll('-', '').slice(0, 8)}`;
}

/** Every profile on Upload-Post with its linked accounts, in one read. */
async function listSocialAccounts(
  apiKey: string,
): Promise<Map<string, Record<string, unknown>>> {
  const listRes = await fetch(
    'https://api.upload-post.com/api/uploadposts/users',
    { headers: { Authorization: `Apikey ${apiKey}` } },
  );
  if (!listRes.ok) throw new Error('Could not read linked accounts. Try again.');
  const listJson = (await listRes.json()) as {
    profiles?: Array<{
      username: string;
      social_accounts?: Record<string, unknown>;
    }>;
  };
  return new Map(
    (listJson.profiles ?? []).map((p) => [p.username, p.social_accounts ?? {}]),
  );
}

async function uploadPostProfileExists(
  apiKey: string,
  username: string,
): Promise<boolean> {
  const listRes = await fetch(
    'https://api.upload-post.com/api/uploadposts/users',
    { headers: { Authorization: `Apikey ${apiKey}` } },
  );
  if (!listRes.ok) return false;
  const listJson = (await listRes.json()) as {
    profiles?: Array<{ username: string }>;
  };
  return (listJson.profiles ?? []).some((p) => p.username === username);
}

async function ensureUploadPostProfile(
  apiKey: string,
  admin: ReturnType<typeof createClient>,
  userId: string,
  companyId: string,
  existing: string | null,
): Promise<string> {
  if (existing) return existing;
  const username = profileUsernameFor(userId, companyId);
  // Reuse a profile that already exists on Upload-Post (e.g. a previous
  // attempt created it but the database write failed) before creating one,
  // since creation counts against the plan's profile limit.
  const alreadyExists = await uploadPostProfileExists(apiKey, username);
  if (!alreadyExists) {
    const createRes = await fetch(
      'https://api.upload-post.com/api/uploadposts/users',
      {
        method: 'POST',
        headers: {
          Authorization: `Apikey ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username }),
      },
    );
    if (!createRes.ok && createRes.status !== 409) {
      const detail = (await createRes.json().catch(() => null)) as {
        error_code?: string;
        message?: string;
      } | null;
      if (detail?.error_code === 'PROFILE_LIMIT_REACHED') {
        throw new Error(
          'The Upload Post account has reached its profile limit. Ask your admin to upgrade the Upload Post plan or remove unused profiles, then try again.',
        );
      }
      throw new Error(
        detail?.message ??
          `could not create upload-post profile: ${JSON.stringify(detail)}`,
      );
    }
  }
  const { error } = await admin
    .from('creator_social_profiles')
    .upsert(
      { creator_id: userId, company_id: companyId, upload_post_profile: username },
      { onConflict: 'creator_id,company_id' },
    );
  if (error) throw error;
  return username;
}

async function fetchSocialAccounts(
  apiKey: string,
  profileUser: string,
): Promise<Record<string, unknown>> {
  const listRes = await fetch(
    'https://api.upload-post.com/api/uploadposts/users',
    { headers: { Authorization: `Apikey ${apiKey}` } },
  );
  const listJson = (await listRes.json()) as {
    profiles?: Array<{
      username: string;
      social_accounts?: Record<string, unknown>;
    }>;
  };
  const profile = (listJson.profiles ?? []).find(
    (p) => p.username === profileUser,
  );
  return profile?.social_accounts ?? {};
}

/** Unlinks one account and leaves the other alone. Answers with what is linked once Upload-Post shows it gone. */
async function unlinkOne(
  apiKey: string,
  profileUser: string,
  platform: 'tiktok' | 'instagram',
): Promise<Record<string, unknown>> {
  const res = await fetch('https://api.upload-post.com/api/uploadposts/users/social', {
    method: 'DELETE',
    headers: { Authorization: `Apikey ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile_username: profileUser, social_platform: platform }),
  });
  // 404: it was never linked, which is where this ends anyway. The read below has the last word.
  if (!res.ok && res.status !== 404) {
    console.error('unlink refused', platform, res.status, (await res.text()).slice(0, 300));
    throw new Error('Could not unlink that account. Try again.');
  }
  for (let i = 0; i < 6; i++) {
    const accounts = (await listSocialAccounts(apiKey)).get(profileUser) ?? {};
    if (!accounts[platform]) return accounts;
    await new Promise((done) => setTimeout(done, 700));
  }
  console.error('unlink still shows linked', platform, profileUser);
  throw new Error('Could not unlink that account. Try again.');
}

/** The public @name of a linked account; null when only TikTok's internal id came back. */
function publicName(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const handle = (value as Record<string, unknown>).handle;
  const name = typeof handle === 'string' ? handle.trim().replace(/^@/, '') : '';
  return /^[A-Za-z0-9._]{1,30}$/.test(name) ? name : null;
}

/** A creator who changed accounts: the names the manager opens follow what is linked now. */
async function keepNames(
  admin: ReturnType<typeof createClient>,
  creatorId: string,
  companyId: string,
  accounts: Record<string, unknown>,
): Promise<void> {
  for (const key of ['tiktok', 'instagram'] as const) {
    const name = publicName(accounts[key]);
    if (!name) continue;
    const column = `${key}_handle`;
    const { error } = await admin
      .from('creator_accounts')
      .update({ [column]: name })
      .eq('creator_id', creatorId)
      .eq('company_id', companyId)
      .neq(column, name);
    if (error) console.error('could not keep the account name', error.message);
  }
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  try {
    const body = (await req.json().catch(() => null)) as Body | null;
    if (!body?.action || !ACTIONS.includes(body.action)) {
      return jsonResponse(
        { error: `expected { action: ${ACTIONS.join('|')} }` },
        400,
      );
    }

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const authHeader = req.headers.get('Authorization') ?? '';

    // Maintenance: delete Upload-Post profiles that belong to no current
    // profile row, freeing plan slots. Manager or platform admin only,
    // then a create+delete probe proves new profiles can be made again.
    if (body.action === 'cleanup_profiles') {
      const { data: opsUser } = await admin.auth.getUser(
        authHeader.replace('Bearer ', ''),
      );
      const { data: opsProfile } = opsUser?.user
        ? await admin
            .from('profiles')
            .select('role')
            .eq('id', opsUser.user.id)
            .maybeSingle()
        : { data: null };
      if (
        !opsProfile ||
        !['admin', 'company_admin', 'campaign_manager'].includes(
          opsProfile.role as string,
        )
      ) {
        return jsonResponse({ error: 'forbidden' }, 403);
      }
      const apiKey = uploadPostKey();
      const listRes = await fetch(
        'https://api.upload-post.com/api/uploadposts/users',
        { headers: { Authorization: `Apikey ${apiKey}` } },
      );
      const listJson = (await listRes.json()) as {
        profiles?: Array<{ username: string }>;
      };
      const existing = (listJson.profiles ?? []).map((p) => p.username);
      const { data: rows } = await admin
        .from('profiles')
        .select('id, upload_post_profile');
      const valid = new Set<string>();
      for (const row of rows ?? []) {
        if (row.upload_post_profile) valid.add(row.upload_post_profile as string);
        valid.add(legacyUsernameFor(row.id as string));
      }
      // The profiles in use: one per person and company. A failed read stops the sweep, never deletes them.
      const { data: linkRows, error: linkError } = await admin
        .from('creator_social_profiles')
        .select('upload_post_profile');
      if (linkError) throw linkError;
      for (const row of linkRows ?? []) valid.add(row.upload_post_profile as string);
      const deleted: string[] = [];
      const failed: Array<{ username: string; detail: string }> = [];
      for (const username of existing) {
        if (valid.has(username)) continue;
        const delRes = await fetch(
          'https://api.upload-post.com/api/uploadposts/users',
          {
            method: 'DELETE',
            headers: {
              Authorization: `Apikey ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ username }),
          },
        );
        if (delRes.ok) deleted.push(username);
        else failed.push({ username, detail: await delRes.text() });
      }
      const probeName = `c_probe${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
      const probeRes = await fetch(
        'https://api.upload-post.com/api/uploadposts/users',
        {
          method: 'POST',
          headers: {
            Authorization: `Apikey ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ username: probeName }),
        },
      );
      const probeDetail = await probeRes.text();
      if (probeRes.ok) {
        await fetch('https://api.upload-post.com/api/uploadposts/users', {
          method: 'DELETE',
          headers: {
            Authorization: `Apikey ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ username: probeName }),
        });
      }
      return jsonResponse({
        existing,
        deleted,
        failed,
        probe_create_ok: probeRes.ok,
        probe_detail: probeRes.ok ? null : probeDetail,
      });
    }

    // Noni's own support read, with the cron secret: what is linked for every creator.
    const cronSecret = Deno.env.get('CRON_SECRET');
    if (body.action === 'team_status' && cronSecret && req.headers.get('x-cron-secret') === cronSecret) {
      const { data: rows, error } = await admin
        .from('creator_social_profiles')
        .select('creator_id, company_id, upload_post_profile');
      if (error) throw error;
      const all = await listSocialAccounts(uploadPostKey());
      return jsonResponse({
        links: (rows ?? []).map((row) => ({
          ...row,
          social_accounts: all.get(row.upload_post_profile as string) ?? null,
        })),
      });
    }

    const { data: userData } = await admin.auth.getUser(
      authHeader.replace('Bearer ', ''),
    );
    if (!userData?.user) return jsonResponse({ error: 'unauthorized' }, 401);

    const { data: caller } = await admin
      .from('profiles')
      .select('id, active_company_id, role, upload_post_profile, full_name')
      .eq('id', userData.user.id)
      .maybeSingle();
    if (!caller) return jsonResponse({ error: 'forbidden' }, 403);
    // Platform admin and company admin inherit campaign manager powers.
    const isManager =
      caller.role === 'campaign_manager' ||
      caller.role === 'admin' ||
      caller.role === 'company_admin';

    const apiKey = uploadPostKey();

    // The company the accounts belong to: the one named, else the one open.
    const companyId =
      (typeof body.company_id === 'string' && body.company_id) ||
      ((caller.active_company_id as string | null) ?? null);

    // Every company the caller creates for with the accounts linked for each,
    // from one read of Upload-Post: the Accounts page in Settings.
    if (body.action === 'status_all') {
      const { data: members, error: membersError } = await admin
        .from('company_members')
        .select('company_id, role, can_create')
        .eq('profile_id', caller.id)
        .is('removed_at', null);
      if (membersError) throw membersError;
      const ids = (members ?? [])
        .filter((m) => m.role === 'creator' || m.can_create === true)
        .map((m) => m.company_id as string);
      if (ids.length === 0) return jsonResponse({ companies: [] });
      const [links, reviews] = await Promise.all([
        admin
          .from('creator_social_profiles')
          .select('company_id, upload_post_profile')
          .eq('creator_id', caller.id)
          .in('company_id', ids),
        admin
          .from('creator_accounts')
          .select('company_id, status, reason')
          .eq('creator_id', caller.id)
          .in('company_id', ids),
      ]);
      if (links.error) throw links.error;
      const profileOf = new Map(
        (links.data ?? []).map((l) => [l.company_id as string, l.upload_post_profile as string]),
      );
      const sentBack = new Map(
        (reviews.data ?? [])
          .filter((r) => r.status === 'needs_changes' && !!r.reason)
          .map((r) => [r.company_id as string, r.reason as string]),
      );
      const all = profileOf.size > 0 ? await listSocialAccounts(apiKey) : new Map<string, Record<string, unknown>>();
      await Promise.all(
        ids.map((id) => keepNames(admin, caller.id as string, id, all.get(profileOf.get(id) ?? '') ?? {})),
      );
      return jsonResponse({
        companies: ids.map((id) => ({
          company_id: id,
          profile: profileOf.get(id) ?? null,
          social_accounts: all.get(profileOf.get(id) ?? '') ?? {},
          sent_back: sentBack.get(id) ?? null,
        })),
      });
    }

    if (body.action === 'team_status') {
      if (!isManager) {
        return jsonResponse({ error: 'forbidden' }, 403);
      }
      const [{ data: creators }, { data: links, error: linksError }] = await Promise.all([
        admin
          .from('company_roster')
          .select('id, full_name, member_role')
          .eq('company_id', caller.active_company_id)
          .or('member_role.eq.creator,can_create.eq.true')
          .order('full_name'),
        admin
          .from('creator_social_profiles')
          .select('creator_id, upload_post_profile')
          .eq('company_id', caller.active_company_id),
      ]);
      if (linksError) throw linksError;
      const profileOf = new Map(
        (links ?? []).map((l) => [l.creator_id as string, l.upload_post_profile as string]),
      );
      const all = profileOf.size > 0 ? await listSocialAccounts(apiKey) : new Map<string, Record<string, unknown>>();

      const members = (creators ?? []).map((c) => {
        const profile = profileOf.get(c.id as string) ?? null;
        return {
          id: c.id,
          full_name: c.full_name,
          profile,
          social_accounts: profile ? (all.get(profile) ?? {}) : {},
        };
      });
      return jsonResponse({ members });
    }

    // Creators manage their own accounts. Admins may inspect a creator via creator_id.
    let targetId = caller.id as string;
    let targetCompany = companyId;
    if (isManager && body.creator_id) {
      const { data: target } = await admin
        .from('company_roster')
        .select('id')
        .eq('id', body.creator_id)
        .eq('company_id', caller.active_company_id)
        .maybeSingle();
      if (!target) {
        return jsonResponse({ error: 'creator not found' }, 404);
      }
      targetId = target.id as string;
      targetCompany = (caller.active_company_id as string | null) ?? null;
    } else {
      // Their own accounts, for a company they create for: a creator, or a manager who also creates.
      let creates = false;
      if (companyId) {
        const { data: member } = await admin
          .from('company_members')
          .select('role, can_create')
          .eq('profile_id', caller.id)
          .eq('company_id', companyId)
          .is('removed_at', null)
          .maybeSingle();
        creates = member?.role === 'creator' || member?.can_create === true;
      }
      if (!creates) {
        if (body.action === 'status') {
          return jsonResponse({ profile: null, social_accounts: {}, full_name: caller.full_name });
        }
        return jsonResponse(
          { error: 'Creators connect their own socials. Open team status to see who is linked.' },
          403,
        );
      }
    }
    if (!targetCompany) return jsonResponse({ error: 'no company' }, 400);

    const { data: target } = await admin
      .from('profiles')
      .select('id, full_name')
      .eq('id', targetId)
      .single();
    const { data: link, error: linkError } = await admin
      .from('creator_social_profiles')
      .select('upload_post_profile')
      .eq('creator_id', targetId)
      .eq('company_id', targetCompany)
      .maybeSingle();
    if (linkError) throw linkError;
    const linked = (link?.upload_post_profile as string | undefined) ?? null;

    if (body.action === 'status') {
      if (!linked) {
        return jsonResponse({
          profile: null,
          social_accounts: {},
          full_name: target.full_name,
        });
      }
      const social_accounts = await fetchSocialAccounts(apiKey, linked);
      if (targetId === caller.id) await keepNames(admin, targetId, targetCompany, social_accounts);
      return jsonResponse({
        profile: linked,
        social_accounts,
        full_name: target.full_name,
      });
    }

    // connect_url / unlink / disconnect: only for their own accounts.
    if (targetId !== caller.id) {
      return jsonResponse({ error: 'only the creator can manage their socials' }, 403);
    }

    // Changing one account: the old one is unlinked first, so the link page
    // starts empty and the only account it can end on is the one picked there.
    if (body.action === 'unlink') {
      if (body.platform !== 'tiktok' && body.platform !== 'instagram') {
        return jsonResponse({ error: 'platform must be tiktok or instagram' }, 400);
      }
      const social_accounts = linked ? await unlinkOne(apiKey, linked, body.platform) : {};
      return jsonResponse({ profile: linked, social_accounts });
    }

    // Unlink both: the whole profile goes, and the next connect_url call
    // recreates a fresh one under the same username.
    if (body.action === 'disconnect') {
      if (linked) {
        const delRes = await fetch(
          'https://api.upload-post.com/api/uploadposts/users',
          {
            method: 'DELETE',
            headers: {
              Authorization: `Apikey ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ username: linked }),
          },
        );
        if (!delRes.ok && delRes.status !== 404) {
          return jsonResponse(
            { error: 'could not unlink accounts', detail: await delRes.text() },
            502,
          );
        }
      }
      const { error } = await admin
        .from('creator_social_profiles')
        .delete()
        .eq('creator_id', caller.id)
        .eq('company_id', targetCompany);
      if (error) throw error;
      return jsonResponse({ profile: null, social_accounts: {} });
    }

    const profileUser = await ensureUploadPostProfile(
      apiKey,
      admin,
      caller.id,
      targetCompany,
      linked,
    );

    const one =
      body.platform === 'tiktok' || body.platform === 'instagram'
        ? body.platform
        : null;
    const jwtRes = await fetch(
      'https://api.upload-post.com/api/uploadposts/users/generate-jwt',
      {
        method: 'POST',
        headers: {
          Authorization: `Apikey ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: profileUser,
          // One platform when the app asks for it (a Connect button per account).
          platforms: one ? [one] : ['tiktok', 'instagram'],
          show_calendar: false,
          // Back to the app when they finish (the app also closes the page once the account shows linked).
          redirect_url: 'noni://social-connected',
          redirect_button_text: 'Back to Noni',
          connect_theme: 'light',
          connect_title: one ? `Connect ${one === 'tiktok' ? 'TikTok' : 'Instagram'}` : 'Connect your accounts',
          connect_description: one
            ? 'Approved posts publish to this account.'
            : 'Link TikTok and Instagram so approved content can post to your accounts.',
        }),
      },
    );
    const jwtJson = (await jwtRes.json()) as {
      success?: boolean;
      access_url?: string;
      message?: string;
    };
    if (!jwtRes.ok || !jwtJson.access_url) {
      return jsonResponse(
        { error: 'could not generate connect url', detail: jwtJson },
        502,
      );
    }
    return jsonResponse({
      profile: profileUser,
      access_url: jwtJson.access_url,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return jsonResponse({ error: message }, 500);
  }
});
