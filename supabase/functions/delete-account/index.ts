// Deletes the signed-in user's own account. Used by both the campaign manager
// and creator apps (lib/account-api.ts deleteMyAccount).
//
// A company admin who is the company's only admin:
//   - with other managers on the team, names one of them in `successors` and
//     that manager becomes the admin (hand_over_company, migration 278).
//     Without a pick the call answers 409 sole_admin with the managers to
//     choose from.
//   - with no other manager, the company's listings close
//     (close_company_listings) and the deletion goes ahead.
// Then: the creator's linked TikTok and Instagram are unlinked at
// Upload-Post, their chat files and avatar leave storage, every row about
// them is erased (prepare_account_deletion -> erase_personal_data), and the
// sign-in is deleted: hard when nothing points at the profile any more,
// otherwise soft with only a blank "Deleted user" row left.
//
// Body: { dry_run?: boolean, successors?: { [companyId]: profileId } }
// Responses:
//   200 { deleted: true, mode: 'hard' | 'soft' }
//   200 { ok: true } for a dry run that would succeed
//   409 { error: 'sole_admin', companies: [{ id, name, managers: [{ id, name }] }] }

import { adminClient, handleCors, jsonResponse } from '../_shared/wp8.ts';

type Body = { dry_run?: boolean; successors?: Record<string, string> };
type Blocking = { id: string; name: string; managers: { id: string; name: string }[] };

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  const admin = adminClient();
  const authHeader = req.headers.get('Authorization') ?? '';
  const { data: auth } = await admin.auth.getUser(authHeader.replace('Bearer ', ''));
  const user = auth?.user;
  if (!user) return jsonResponse({ error: 'unauthorized' }, 401);

  const body = ((await req.json().catch(() => ({}))) ?? {}) as Body;

  try {
    const { data: profile } = await admin
      .from('profiles')
      .select('role, avatar_path')
      .eq('id', user.id)
      .maybeSingle();
    if (profile?.role === 'admin') {
      return jsonResponse({ error: 'platform_admin', message: 'The platform admin account cannot be deleted from the app.' }, 403);
    }

    // Companies where the caller is an active company admin.
    const { data: adminRows, error: adminErr } = await admin
      .from('company_members')
      .select('company_id')
      .eq('profile_id', user.id)
      .eq('role', 'company_admin')
      .is('removed_at', null);
    if (adminErr) throw adminErr;

    const blocking: Blocking[] = [];
    const handovers: { companyId: string; to: string }[] = [];
    const closing: string[] = [];
    for (const row of adminRows ?? []) {
      const companyId = row.company_id as string;
      const { data: others, error } = await admin
        .from('company_members')
        .select('profile_id, role')
        .eq('company_id', companyId)
        .is('removed_at', null)
        .neq('profile_id', user.id);
      if (error) throw error;
      const list = others ?? [];
      if (list.some((m) => m.role === 'company_admin')) continue;
      const managerIds = list.filter((m) => m.role === 'campaign_manager').map((m) => m.profile_id as string);
      if (managerIds.length === 0) {
        closing.push(companyId);
        continue;
      }
      const pick = body.successors?.[companyId];
      if (pick && managerIds.includes(pick)) {
        handovers.push({ companyId, to: pick });
        continue;
      }
      const [{ data: company }, { data: people }] = await Promise.all([
        admin.from('companies').select('name').eq('id', companyId).maybeSingle(),
        admin.from('profiles').select('id, full_name').in('id', managerIds),
      ]);
      blocking.push({
        id: companyId,
        name: (company?.name as string | undefined) ?? 'your company',
        managers: (people ?? []).map((p) => ({ id: p.id as string, name: ((p.full_name as string | null) ?? '').trim() || 'Manager' })),
      });
    }
    if (blocking.length > 0) {
      return jsonResponse({ error: 'sole_admin', companies: blocking }, 409);
    }

    if (body.dry_run) return jsonResponse({ ok: true });

    for (const h of handovers) {
      const { error } = await admin.rpc('hand_over_company', { p_company: h.companyId, p_from: user.id, p_to: h.to });
      if (error) throw error;
    }
    for (const companyId of closing) {
      const { error } = await admin.rpc('close_company_listings', { p_company: companyId });
      if (error) throw error;
    }

    // What has to leave other systems, read before the rows go.
    const [{ data: socials }, { data: chatFiles }, { data: memberships }] = await Promise.all([
      admin.from('creator_social_profiles').select('upload_post_profile').eq('creator_id', user.id),
      admin.from('manager_messages').select('media_path').eq('author_id', user.id).not('media_path', 'is', null),
      admin.from('company_members').select('company_id').eq('profile_id', user.id),
    ]);

    const { data: hardOk, error: prepErr } = await admin.rpc('prepare_account_deletion', { p_user: user.id });
    if (prepErr) throw prepErr;

    // Linked TikTok and Instagram: Upload-Post drops the whole profile (as social-connect's disconnect does).
    const uploadPostKey = Deno.env.get('UPLOAD_POST_API_KEY');
    for (const s of socials ?? []) {
      const username = s.upload_post_profile as string | null;
      if (!username || !uploadPostKey) continue;
      await fetch('https://api.upload-post.com/api/uploadposts/users', {
        method: 'DELETE',
        headers: { Authorization: `Apikey ${uploadPostKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username }),
      }).catch((e) => console.error('upload-post unlink failed', username, e));
    }

    // Files: the avatar, pictures and videos sent in manager chats, and the creator's own 1:1 thread folder.
    const avatar = profile?.avatar_path as string | null | undefined;
    if (avatar) {
      await admin.storage.from('avatars').remove([avatar]).catch(() => undefined);
    }
    const sent = (chatFiles ?? []).map((m) => m.media_path as string).filter(Boolean);
    for (let i = 0; i < sent.length; i += 100) {
      await admin.storage.from('manager-chat').remove(sent.slice(i, i + 100)).catch(() => undefined);
    }
    for (const m of memberships ?? []) {
      const folder = `${m.company_id as string}/chat/${user.id}`;
      const { data: files } = await admin.storage.from('videos').list(folder, { limit: 1000 });
      const paths = (files ?? []).map((f) => `${folder}/${f.name}`);
      if (paths.length) await admin.storage.from('videos').remove(paths).catch(() => undefined);
    }

    if (hardOk === true) {
      const { error } = await admin.auth.admin.deleteUser(user.id);
      if (!error) return jsonResponse({ deleted: true, mode: 'hard' });
      console.error('hard delete failed, soft deleting', error.message);
    }
    const { error: softErr } = await admin.auth.admin.deleteUser(user.id, true);
    if (softErr) throw softErr;
    return jsonResponse({ deleted: true, mode: 'soft' });
  } catch (e) {
    console.error('delete-account failed', e);
    return jsonResponse({ error: e instanceof Error ? e.message : 'delete failed' }, 500);
  }
});
