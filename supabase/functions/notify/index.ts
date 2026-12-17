import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { handleCors, jsonResponse } from '../_shared/wp8.ts';
import {
  adminRecipients,
  creatorRecipients,
  mutedProfileIds,
  sendPushWithPrefs as sendPush,
  recipientsForProfiles,
  MANAGER_ROLES,
  type PushMessage,
} from '../_shared/push.ts';
import { creatorLink, managerLink } from '../_shared/deep-link.ts';
import {
  isManagerOf,
  isMemberOf,
  MANAGER_MEMBER_ROLES,
} from '../_shared/membership.ts';

type NotifyEvent =
  | 'submitted'
  | 'approved'
  | 'changes_requested'
  | 'comment'
  | 'published'
  | 'message'
  | 'manager_message'
  | 'account_submitted'
  | 'account_decided'
  | 'music_pending'
  | 'music_approved'
  | 'music_changes'
  | 'post_live'
  | 'post_failed'
  | 'streak_bonus'
  | 'streak_progress'
  | 'company_topup'
  | 'credits_low'
  | 'bounty_earned';

type NotifyBody = {
  task_id?: string;
  assignment_id?: string;
  campaign_id?: string;
  creator_id?: string;
  company_id?: string;
  /** account_submitted only, so the tap opens the review screen. */
  account_id?: string;
  /** account_decided only. */
  status?: 'approved' | 'needs_changes';
  /** streak_bonus / streak_progress / bounty_earned / company_topup. */
  streak?: number;
  days?: number;
  amount_cents?: number;
  /** manager_message only. */
  chat_id?: string;
  /** message / manager_message: first line of the message. */
  preview?: string;
  event: NotifyEvent;
};

const EVENTS: NotifyEvent[] = [
  'submitted',
  'approved',
  'changes_requested',
  'comment',
  'published',
  'message',
  'manager_message',
  'account_submitted',
  'account_decided',
  'music_pending',
  'music_approved',
  'music_changes',
  'post_live',
  'post_failed',
  'streak_bonus',
  'streak_progress',
  'company_topup',
  'credits_low',
  'bounty_earned',
];

const SERVICE_EVENTS: NotifyEvent[] = [
  'company_topup',
  'credits_low',
  'bounty_earned',
  'post_live',
  // publish-due ran out of tries on an approved post.
  'post_failed',
  // Fired by render-submission once the edit is ready to watch, not at submit.
  'submitted',
];

const ET = 'America/New_York';

function formatCentsLabel(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

function previewText(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return null;
  return trimmed.length > 120 ? trimmed.slice(0, 120) : trimmed;
}

/**
 * When an approved post goes out, in the creator's own time: "It will be posted to your TikTok and IG at 3:23 PM
 * tomorrow" (the owner's line, 2026-12-11). Approved outside the posting window it is tomorrow, or the next day
 * the campaign posts on.
 */
function approvedBody(publishAt: string | null, zone: string | null): string {
  const where = 'It will be posted to your TikTok and IG';
  if (!publishAt) return `${where} soon`;
  const at = new Date(publishAt);
  if (at.getTime() - Date.now() < 15 * 60_000) return `${where} in a few minutes`;
  let tz = ET;
  try {
    if (zone) {
      new Intl.DateTimeFormat('en-US', { timeZone: zone });
      tz = zone;
    }
  } catch {
    tz = ET;
  }
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(at);
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const day = dayKey.format(at);
  if (day === dayKey.format(new Date())) return `${where} at ${time} today`;
  if (day === dayKey.format(new Date(Date.now() + 86_400_000))) return `${where} at ${time} tomorrow`;
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(at);
  return `${where} at ${time} on ${weekday}`;
}

/** What the manager wrote with the approval, in quotes under the push; null when they wrote nothing. */
async function approvalNote(admin: SupabaseClient, subject: Subject): Promise<string | null> {
  if (!subject.data.assignment_id) return null;
  const { data } = await admin
    .from('review_events')
    .select('note, submissions!inner(assignment_id)')
    .eq('submissions.assignment_id', subject.data.assignment_id)
    .eq('action', 'approved')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const note = previewText((data?.note as string | null | undefined) ?? undefined);
  return note ? `"${note}"` : null;
}

type Caller = {
  userId: string;
  companyId: string;
  role: string;
  platformAdmin: boolean;
  name: string | null;
};

/** Normalized subject: works for a content task or an assignment. */
type Subject = {
  title: string;
  company_id: string;
  creator_id: string | null;
  publish_at: string | null;
  format: string | null;
  data: Record<string, string>;
};

async function resolveSubject(
  admin: SupabaseClient,
  body: NotifyBody,
): Promise<Subject | null> {
  if (body.assignment_id) {
    const { data: assignment } = await admin
      .from('assignments')
      .select('id, company_id, creator_id, publish_at, briefs:brief_id ( title, format )')
      .eq('id', body.assignment_id)
      .maybeSingle();
    if (!assignment) return null;
    const brief = Array.isArray(assignment.briefs)
      ? assignment.briefs[0]
      : assignment.briefs;
    return {
      title: (brief?.title as string | undefined) ?? 'Your post',
      company_id: assignment.company_id as string,
      creator_id: assignment.creator_id as string,
      publish_at: (assignment.publish_at as string | null) ?? null,
      format: (brief?.format as string | undefined) ?? null,
      data: {
        assignment_id: assignment.id as string,
        company_id: assignment.company_id as string,
      },
    };
  }
  const { data: task } = await admin
    .from('content_tasks')
    .select('id, title, company_id, assigned_to')
    .eq('id', body.task_id!)
    .maybeSingle();
  if (!task) return null;
  return {
    title: task.title as string,
    company_id: task.company_id as string,
    creator_id: task.assigned_to as string | null,
    publish_at: null,
    format: null,
    data: { task_id: task.id as string, company_id: task.company_id as string },
  };
}

/** Creator side link for a subject: assignment when present, else legacy task. */
function subjectCreatorLink(subject: Subject): string {
  return subject.data.assignment_id
    ? creatorLink(subject.company_id, 'assignment', subject.data.assignment_id)
    : creatorLink(subject.company_id, 'post', subject.data.task_id);
}

async function profileName(
  admin: SupabaseClient,
  profileId: string | null,
  fallback: string,
): Promise<string> {
  if (!profileId) return fallback;
  const { data } = await admin
    .from('profiles')
    .select('full_name')
    .eq('id', profileId)
    .maybeSingle();
  return (data?.full_name as string | null) ?? fallback;
}

async function postPlatformUrls(
  admin: SupabaseClient,
  subject: Subject,
): Promise<Record<string, string>> {
  let query = admin.from('posts').select('platform, post_url');
  if (subject.data.assignment_id) {
    query = query.eq('assignment_id', subject.data.assignment_id);
  } else {
    query = query.eq('task_id', subject.data.task_id).is('assignment_id', null);
  }
  const { data: posts } = await query;

  const urls: Record<string, string> = {};
  for (const post of posts ?? []) {
    if (post.platform && post.post_url) {
      urls[`${post.platform}_url`] = post.post_url as string;
    }
  }
  return urls;
}

/** post_live: platform deep links ride in the data payload. */
function postLiveMessage(
  subject: Subject,
  urls: Record<string, string>,
): PushMessage {
  const needsMusic = subject.format === 'photo_carousel';
  return {
    title: 'Your post is live',
    body: needsMusic
      ? `Time to add the music to ${subject.title}.`
      : `${subject.title} just posted.`,
    data: {
      ...subject.data,
      ...urls,
      event: 'post_live',
      company_id: subject.company_id,
      deep_link: subject.data.assignment_id
        ? creatorLink(subject.company_id, 'posts', subject.data.assignment_id)
        : subjectCreatorLink(subject),
      creator_id: subject.creator_id,
      ...(needsMusic ? { music: '1' } : {}),
    },
  };
}

type ManagerChat = {
  id: string;
  company_id: string;
  kind: 'brief' | 'dm' | 'channel';
  campaign_id: string | null;
  user_a: string | null;
  user_b: string | null;
  name: string | null;
  all_creators: boolean;
  created_by: string | null;
  is_general?: boolean;
};

async function managerChatRecipients(
  admin: SupabaseClient,
  chat: ManagerChat,
): Promise<{ ids: Set<string>; title: string }> {
  const ids = new Set<string>();

  if (chat.kind === 'dm') {
    if (chat.user_a) ids.add(chat.user_a);
    if (chat.user_b) ids.add(chat.user_b);
    return { ids, title: '' };
  }

  if (chat.kind === 'brief') {
    const { data: managers } = await admin
      .from('company_roster')
      .select('id')
      .eq('company_id', chat.company_id)
      .in('member_role', MANAGER_MEMBER_ROLES);
    for (const m of managers ?? []) ids.add(m.id as string);

    let title = 'Brief chat';
    if (chat.campaign_id) {
      const { data: assigned } = await admin
        .from('assignments')
        .select('creator_id')
        .eq('company_id', chat.company_id)
        .eq('campaign_id', chat.campaign_id);
      for (const a of assigned ?? []) ids.add(a.creator_id as string);

      const { data: campaign } = await admin
        .from('campaigns')
        .select('week_number')
        .eq('id', chat.campaign_id)
        .maybeSingle();
      if (typeof campaign?.week_number === 'number') {
        title = `Week ${campaign.week_number} brief`;
      }
    }
    return { ids, title };
  }

  if (chat.is_general) {
    const { data: everyone } = await admin
      .from('company_roster')
      .select('id')
      .eq('company_id', chat.company_id);
    for (const p of everyone ?? []) ids.add(p.id as string);
    return { ids, title: 'General' };
  }

  // channel
  const { data: members } = await admin
    .from('manager_chat_members')
    .select('profile_id')
    .eq('chat_id', chat.id);
  for (const m of members ?? []) ids.add(m.profile_id as string);
  if (chat.created_by) ids.add(chat.created_by);

  const { data: profiles } = await admin
    .from('company_roster')
    .select('id, member_role, can_create')
    .eq('company_id', chat.company_id);
  for (const p of profiles ?? []) {
    const role = p.member_role as string;
    const canCreate = Boolean(p.can_create);
    if (role === 'company_admin') ids.add(p.id as string);
    if (chat.all_creators && (role === 'creator' || canCreate)) {
      ids.add(p.id as string);
    }
  }
  return { ids, title: `#${chat.name ?? 'channel'}` };
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  const body = (await req.json().catch(() => null)) as NotifyBody | null;
  if (!body || !EVENTS.includes(body.event)) {
    return jsonResponse(
      { error: 'expected { task_id | assignment_id | campaign_id, event }' },
      400,
    );
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const cronSecret = Deno.env.get('CRON_SECRET');
  const cronHeader = req.headers.get('x-cron-secret');
  const isService =
    Boolean(cronSecret && cronHeader && cronHeader === cronSecret);

  let caller: Caller | null = null;
  if (!isService) {
    // Caller must be an authenticated member of the subject's company.
    const authHeader = req.headers.get('Authorization') ?? '';
    const { data: userData } = await admin.auth.getUser(
      authHeader.replace('Bearer ', ''),
    );
    if (!userData?.user) {
      return jsonResponse({ error: 'unauthorized' }, 401);
    }
    const { data: profile } = await admin
      .from('profiles')
      .select('active_company_id, role, full_name')
      .eq('id', userData.user.id)
      .maybeSingle();
    if (!profile) return jsonResponse({ error: 'forbidden' }, 403);
    // Company admins and the platform admin act as campaign managers inside
    // their own company, same as the is_campaign_manager() SQL helper.
    const role = profile.role as string;
    caller = {
      userId: userData.user.id,
      companyId: profile.active_company_id as string,
      role: MANAGER_ROLES.includes(role) ? 'campaign_manager' : role,
      platformAdmin: role === 'admin',
      name: (profile.full_name as string | null) ?? null,
    };
  } else if (!SERVICE_EVENTS.includes(body.event)) {
    return jsonResponse({ error: 'forbidden' }, 403);
  }

  try {
    // Service / admin credit events (prepaid balance).
    if (
      body.event === 'company_topup' ||
      body.event === 'credits_low' ||
      body.event === 'bounty_earned'
    ) {
      const companyId = body.company_id ?? caller?.companyId;
      if (!companyId) {
        return jsonResponse({ error: `${body.event} expects { company_id }` }, 400);
      }
      if (
        caller &&
        !(await isMemberOf(admin, caller.userId, companyId, caller.platformAdmin))
      ) {
        return jsonResponse({ error: 'forbidden' }, 403);
      }

      if (body.event === 'credits_low') {
        const recipients = await adminRecipients(admin, companyId);
        const sent = await sendPush(admin, recipients, {
          title: 'Credits low',
          body: 'Add credits to keep paying bounties.',
          data: {
            event: body.event,
            company_id: companyId,
            deep_link: managerLink(companyId, 'settings'),
          },
        });
        return jsonResponse({ sent });
      }

      if (body.event === 'company_topup') {
        const amountCents =
          typeof body.amount_cents === 'number' ? body.amount_cents : 0;
        const recipients = await adminRecipients(admin, companyId);
        const sent = await sendPush(admin, recipients, {
          title: 'Credits added',
          body:
            amountCents > 0
              ? `${formatCentsLabel(amountCents)} added to your credits.`
              : 'Credits were added to your account.',
          data: {
            event: body.event,
            company_id: companyId,
            deep_link: managerLink(companyId, 'settings'),
            amount_cents: String(amountCents),
          },
        });
        return jsonResponse({ sent });
      }

      // bounty_earned
      const creatorId = body.creator_id;
      if (!creatorId) {
        return jsonResponse({ error: 'bounty_earned expects { creator_id }' }, 400);
      }
      const amountCents =
        typeof body.amount_cents === 'number' ? body.amount_cents : 0;
      const recipients = await creatorRecipients(admin, creatorId, companyId);
      const sent = await sendPush(admin, recipients, {
        title: 'Bounty paid',
        body: `${formatCentsLabel(amountCents)} just hit your wallet.`,
        data: {
          event: body.event,
          company_id: companyId,
          deep_link: body.assignment_id
            ? creatorLink(companyId, 'assignment', body.assignment_id)
            : creatorLink(companyId, 'home'),
          creator_id: creatorId,
          assignment_id: body.assignment_id ?? null,
          amount_cents: String(amountCents),
        },
      });
      return jsonResponse({ sent });
    }

    // From here only post_live and submitted (the render saying the edit is
    // ready to review) may run without a user caller.
    if (!caller && body.event !== 'post_live' && body.event !== 'submitted') {
      return jsonResponse({ error: 'unauthorized' }, 401);
    }

    // Campaign-level: new week published, admin -> one creator.
    if (body.event === 'published') {
      if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);
      if (!body.campaign_id || !body.creator_id) {
        return jsonResponse(
          { error: 'published event expects { campaign_id, creator_id }' },
          400,
        );
      }
      const { data: campaign } = await admin
        .from('campaigns')
        .select('id, company_id')
        .eq('id', body.campaign_id)
        .maybeSingle();
      if (!campaign) return jsonResponse({ error: 'campaign not found' }, 404);
      const campaignCompanyId = campaign.company_id as string;
      if (
        !(await isManagerOf(admin, caller.userId, campaignCompanyId, caller.platformAdmin))
      ) {
        return jsonResponse({ error: 'forbidden' }, 403);
      }
      const recipients = await creatorRecipients(admin, body.creator_id, campaignCompanyId);
      const sent = await sendPush(admin, recipients, {
        title: 'New week is live',
        body: 'Your posts for this week are ready.',
        data: {
          campaign_id: campaign.id,
          company_id: campaignCompanyId,
          event: body.event,
          deep_link: creatorLink(campaignCompanyId, 'home'),
        },
      });
      return jsonResponse({ sent });
    }

    // Manager chats: brief threads, manager DMs, channels.
    if (body.event === 'manager_message') {
      if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);
      if (!body.chat_id) {
        return jsonResponse({ error: 'manager_message expects { chat_id }' }, 400);
      }
      const { data: chatRow } = await admin
        .from('manager_chats')
        .select(
          'id, company_id, kind, campaign_id, user_a, user_b, name, all_creators, created_by, is_general',
        )
        .eq('id', body.chat_id)
        .maybeSingle();
      if (!chatRow) return jsonResponse({ error: 'chat not found' }, 404);
      const chat = chatRow as ManagerChat;
      if (
        !(await isMemberOf(admin, caller.userId, chat.company_id, caller.platformAdmin))
      ) {
        return jsonResponse({ error: 'forbidden' }, 403);
      }

      const sender = caller.name ?? 'Someone';
      const preview = previewText(body.preview);
      const { ids, title } = await managerChatRecipients(admin, chat);
      const muted = await mutedProfileIds(admin, { chatId: chat.id });
      ids.delete(caller.userId);
      for (const id of muted) ids.delete(id);

      const recipients = await recipientsForProfiles(admin, [...ids]);
      const { data: roster } = await admin
        .from('company_roster')
        .select('id, member_role')
        .eq('company_id', chat.company_id)
        .in('id', [...ids]);
      const managerIds = new Set(
        (roster ?? [])
          .filter((r) => MANAGER_MEMBER_ROLES.includes(r.member_role as string))
          .map((r) => r.id as string),
      );
      const managers = recipients.filter((r) => managerIds.has(r.profileId));
      const creators = recipients.filter((r) => !managerIds.has(r.profileId));
      const messageFor = (deepLink: string): PushMessage =>
        chat.kind === 'dm'
          ? {
              title: sender,
              body: preview ?? 'Sent you a message.',
              data: {
                event: body.event,
                chat_id: chat.id,
                company_id: chat.company_id,
                deep_link: deepLink,
              },
            }
          : {
              title,
              body: preview ? `${sender}: ${preview}` : `${sender} sent a message.`,
              data: {
                event: body.event,
                chat_id: chat.id,
                company_id: chat.company_id,
                deep_link: deepLink,
              },
            };
      const managerSent = await sendPush(
        admin,
        managers,
        messageFor(managerLink(chat.company_id, 'messages', chat.id)),
      );
      const creatorSent = await sendPush(
        admin,
        creators,
        messageFor(creatorLink(chat.company_id, 'channel', chat.id)),
      );
      return jsonResponse({ sent: managerSent + creatorSent });
    }

    // Creator-level: messaging, account approval, streak rewards.
    if (
      body.event === 'message' ||
      body.event === 'account_submitted' ||
      body.event === 'account_decided' ||
      body.event === 'streak_bonus' ||
      body.event === 'streak_progress'
    ) {
      if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);
      const creatorId =
        body.creator_id ?? (caller.role === 'campaign_manager' ? null : caller.userId);
      if (!creatorId) {
        return jsonResponse({ error: `${body.event} expects { creator_id }` }, 400);
      }
      // Creators may only fire events about their own thread and account.
      if (caller.role !== 'campaign_manager' && creatorId !== caller.userId) {
        return jsonResponse({ error: 'forbidden' }, 403);
      }
      const { data: creator } = await admin
        .from('company_roster')
        .select('id, full_name')
        .eq('id', creatorId)
        .eq('company_id', caller.companyId)
        .maybeSingle();
      if (!creator) {
        return jsonResponse({ error: 'creator not found' }, 404);
      }
      const name = (creator.full_name as string | null) ?? 'A creator';

      if (body.event === 'account_submitted') {
        const recipients = await adminRecipients(admin, caller.companyId);
        const sent = await sendPush(admin, recipients, {
          title: 'Accounts ready to review',
          body: `${name} submitted their TikTok and Instagram.`,
          data: {
            creator_id: creatorId,
            company_id: caller.companyId,
            event: body.event,
            deep_link: body.account_id
              ? managerLink(caller.companyId, 'account-approval', body.account_id)
              : managerLink(caller.companyId, 'creator', creatorId),
            ...(body.account_id ? { account_id: body.account_id } : {}),
          },
        });
        return jsonResponse({ sent });
      }

      // account_decided: admin's verdict back to the creator.
      if (body.event === 'account_decided') {
        if (caller.role !== 'campaign_manager') {
          return jsonResponse({ error: 'forbidden' }, 403);
        }
        const approved = body.status === 'approved';
        const recipients = await creatorRecipients(admin, creatorId, caller.companyId);
        const sent = await sendPush(admin, recipients, {
          title: approved ? 'Accounts approved' : 'Accounts need changes',
          body: approved
            ? 'You are all set, time to make your first post!'
            : 'Open account setup to see what to fix.',
          data: {
            creator_id: creatorId,
            company_id: caller.companyId,
            event: body.event,
            deep_link: creatorLink(caller.companyId, 'home'),
          },
        });
        return jsonResponse({ sent });
      }

      if (body.event === 'streak_bonus' || body.event === 'streak_progress') {
        const amountCents =
          typeof body.amount_cents === 'number' ? body.amount_cents : 0;
        const amountLabel = formatCentsLabel(amountCents);
        const recipients = await creatorRecipients(admin, creatorId, caller.companyId);
        const streakLink = body.assignment_id
          ? creatorLink(caller.companyId, 'assignment', body.assignment_id)
          : creatorLink(caller.companyId, 'home');
        if (body.event === 'streak_bonus') {
          const streak = typeof body.streak === 'number' ? body.streak : 0;
          const sent = await sendPush(admin, recipients, {
            title: `${amountLabel} streak bonus`,
            body: `${streak} day streak locked in. It is in your wallet.`,
            data: {
              creator_id: creatorId,
              company_id: caller.companyId,
              event: body.event,
              deep_link: streakLink,
              streak: String(streak),
              amount_cents: String(amountCents),
            },
          });
          return jsonResponse({ sent });
        }
        const days = typeof body.days === 'number' ? body.days : 0;
        const sent = await sendPush(admin, recipients, {
          title: `${amountLabel} almost yours`,
          body: `Post tomorrow to lock in your ${days} day streak bonus.`,
          data: {
            creator_id: creatorId,
            company_id: caller.companyId,
            event: body.event,
            deep_link: streakLink,
            days: String(days),
            amount_cents: String(amountCents),
          },
        });
        return jsonResponse({ sent });
      }

      // message: creator -> managers (minus mutes); manager -> that creator.
      const preview = previewText(body.preview);
      const fromManager = caller.role === 'campaign_manager';
      const recipients = fromManager
        ? await creatorRecipients(admin, creatorId, caller.companyId)
        : await adminRecipients(
            admin,
            caller.companyId,
            await mutedProfileIds(admin, { creatorId }),
          );
      const sent = await sendPush(admin, recipients, {
        title: fromManager ? (caller.name ?? 'Your manager') : name,
        body: preview ?? 'Sent you a message.',
        data: {
          creator_id: creatorId,
          company_id: caller.companyId,
          event: body.event,
          deep_link: fromManager
            ? creatorLink(caller.companyId, 'chat')
            : managerLink(caller.companyId, 'chat', creatorId),
        },
      });
      return jsonResponse({ sent });
    }

    // Everything else is keyed by an assignment or a legacy content task.
    if (!body.task_id && !body.assignment_id) {
      return jsonResponse(
        { error: 'expected { task_id | assignment_id, event }' },
        400,
      );
    }
    // 'submitted' is fired by render-submission once the edit is ready to
    // watch. Older app builds still fire it at submit time; ignore those so
    // managers are never pushed to a post that is still rendering.
    if (body.event === 'submitted' && !isService) {
      return jsonResponse({ sent: 0, skipped: 'submitted fires when the render is ready' });
    }
    const subject = await resolveSubject(admin, body);
    if (!subject) return jsonResponse({ error: 'subject not found' }, 404);
    if (
      caller &&
      !(await isMemberOf(admin, caller.userId, subject.company_id, caller.platformAdmin))
    ) {
      return jsonResponse({ error: 'forbidden' }, 403);
    }

    // Manager-bound events.
    if (
      body.event === 'submitted' ||
      body.event === 'music_pending' ||
      body.event === 'post_failed' ||
      (body.event === 'comment' && caller?.role !== 'campaign_manager')
    ) {
      const recipients = await adminRecipients(admin, subject.company_id);
      const reviewLink = subject.data.assignment_id
        ? managerLink(subject.company_id, 'review', subject.data.assignment_id)
        : managerLink(subject.company_id, 'home');
      let message: PushMessage;
      if (body.event === 'submitted') {
        const creatorName = await profileName(admin, subject.creator_id, 'A creator');
        message = {
          title: 'New post to review',
          body: `${creatorName} submitted ${subject.title}.`,
          data: {
            ...subject.data,
            event: body.event,
            company_id: subject.company_id,
            deep_link: reviewLink,
          },
        };
      } else if (body.event === 'post_failed') {
        const creatorName = await profileName(admin, subject.creator_id, 'A creator');
        message = {
          title: `${creatorName}'s post did not go out!`,
          body: `Click here to try ${subject.title} again`,
          data: {
            ...subject.data,
            event: body.event,
            company_id: subject.company_id,
            deep_link: reviewLink,
          },
        };
      } else if (body.event === 'music_pending') {
        const creatorName = await profileName(admin, subject.creator_id, 'A creator');
        message = {
          title: 'Music ready to review',
          body: `${creatorName} added music to ${subject.title}.`,
          data: {
            ...subject.data,
            event: body.event,
            company_id: subject.company_id,
            deep_link: subject.data.assignment_id
              ? managerLink(subject.company_id, 'music', subject.data.assignment_id)
              : managerLink(subject.company_id, 'home'),
          },
        };
      } else {
        message = {
          title: 'New comment',
          body: `${subject.title} has a new comment.`,
          data: {
            ...subject.data,
            event: body.event,
            company_id: subject.company_id,
            deep_link: reviewLink,
          },
        };
      }
      const sent = await sendPush(admin, recipients, message);
      return jsonResponse({ sent });
    }

    // Creator-bound events.
    if (!subject.creator_id) return jsonResponse({ sent: 0 });
    const recipients = await creatorRecipients(
      admin,
      subject.creator_id,
      subject.company_id,
    );

    if (body.event === 'post_live') {
      const urls = await postPlatformUrls(admin, subject);
      const creatorSent = await sendPush(admin, recipients, postLiveMessage(subject, urls));
      const creatorName = await profileName(admin, subject.creator_id, 'A creator');
      const managerRecipients = await adminRecipients(admin, subject.company_id);
      const managerSent = await sendPush(admin, managerRecipients, {
        title: 'Post is live',
        body: `${creatorName} just posted ${subject.title}.`,
        data: {
          ...subject.data,
          ...urls,
          event: 'post_live',
          company_id: subject.company_id,
          deep_link: subject.data.assignment_id
            ? managerLink(subject.company_id, 'review', subject.data.assignment_id)
            : managerLink(subject.company_id, 'home'),
          creator_id: subject.creator_id,
        },
      });
      return jsonResponse({ sent: creatorSent + managerSent });
    }

    const postsLink = subject.data.assignment_id
      ? creatorLink(subject.company_id, 'posts', subject.data.assignment_id)
      : subjectCreatorLink(subject);
    let message: PushMessage;
    if (body.event === 'music_approved') {
      message = {
        title: 'Music approved',
        body: 'Your music got approved, time to start earning!',
        data: {
          ...subject.data,
          event: body.event,
          company_id: subject.company_id,
          deep_link: postsLink,
        },
      };
    } else if (body.event === 'music_changes') {
      message = {
        title: 'Music needs changes',
        body: `Open ${subject.title} to see what to fix.`,
        data: {
          ...subject.data,
          event: body.event,
          company_id: subject.company_id,
          deep_link: postsLink,
        },
      };
    } else if (body.event === 'approved') {
      const { data: who } = subject.creator_id
        ? await admin.from('profiles').select('timezone').eq('id', subject.creator_id).maybeSingle()
        : { data: null };
      message = {
        title: 'Your post got approved!',
        body: [approvedBody(subject.publish_at, (who?.timezone as string | null | undefined) ?? null), await approvalNote(admin, subject)]
          .filter(Boolean)
          .join('\n'),
        data: {
          ...subject.data,
          event: body.event,
          company_id: subject.company_id,
          deep_link: subjectCreatorLink(subject),
        },
      };
    } else if (body.event === 'changes_requested') {
      message = {
        title: 'Changes requested',
        body: `${subject.title} needs another take. Open it to see the notes.`,
        data: {
          ...subject.data,
          event: body.event,
          company_id: subject.company_id,
          deep_link: subjectCreatorLink(subject),
        },
      };
    } else {
      message = {
        title: 'New comment',
        body: `${subject.title} has a new comment.`,
        data: {
          ...subject.data,
          event: body.event,
          company_id: subject.company_id,
          deep_link: subjectCreatorLink(subject),
        },
      };
    }

    const sent = await sendPush(admin, recipients, message);
    return jsonResponse({ sent });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return jsonResponse({ error: message }, 502);
  }
});
