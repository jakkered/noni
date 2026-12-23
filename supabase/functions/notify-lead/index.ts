// Emails the founders when someone fills in a form on the public site: a
// creator application, a request for a call, the waitlist, a business or
// Enterprise enquiry. Fired by a trigger on public.leads (noni-web migration
// leads_creator_call) through pg_net with the cron secret. Cron secret only.
//
// Env: RESEND_API_KEY, INVITE_FROM_EMAIL (the verified sender), optional
// LEADS_TO_EMAIL (defaults to founders@usenoni.app).

import { expoSend } from '../_shared/push.ts';
import { adminClient, handleCors, jsonResponse } from '../_shared/wp8.ts';

const DEFAULT_TO = 'founders@usenoni.app';
/** The Noni thread belongs to no company; the link grammar still wants an id. */
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';

const SUBJECT: Record<string, (name: string, company: string | null) => string> = {
  creator: (name) => `New creator signed up: ${name}`,
  call: (name, company) => `Call requested: ${company ?? name}`,
  business: (name, company) => `New company wants Noni: ${company ?? name}`,
  enterprise: (name, company) => `Enterprise enquiry: ${company ?? name}`,
  waitlist: (name) => `New waitlist sign-up: ${name}`,
  testflight: (name) => `TestFlight invite requested: ${name}`,
};

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A company asked for a new Scout search (trigger on public.scout_requests). */
async function scoutRequest(id: string): Promise<Response> {
  const admin = adminClient();
  const { data: request, error } = await admin
    .from('scout_requests')
    .select('id, company_id, brief')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!request) return jsonResponse({ error: 'not found' }, 404);
  const { data: company } = await admin.from('companies').select('name').eq('id', request.company_id).maybeSingle();
  const name = String(company?.name ?? 'A company');

  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('INVITE_FROM_EMAIL');
  if (!apiKey || !from) throw new Error('RESEND_API_KEY / INVITE_FROM_EMAIL missing');
  const link = `https://usenoni.app/ops/scout/${request.company_id}`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;color:#0f1720"><p style="white-space:pre-wrap">${esc(request.brief)}</p><p><a href="${link}">Open ${esc(name)} in Scout</a></p></div>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [Deno.env.get('LEADS_TO_EMAIL') ?? DEFAULT_TO],
      subject: `Scout search requested: ${name}`,
      html,
    }),
  });
  if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return jsonResponse({ ok: true });
}

/** A company asked Noni to change how it pays creators (trigger on public.terms_requests). */
async function termsRequest(id: string): Promise<Response> {
  const admin = adminClient();
  const { data: request, error } = await admin
    .from('terms_requests')
    .select('id, company_id, body')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!request) return jsonResponse({ error: 'not found' }, 404);
  const { data: company } = await admin.from('companies').select('name').eq('id', request.company_id).maybeSingle();
  const name = String(company?.name ?? 'A company');

  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('INVITE_FROM_EMAIL');
  if (!apiKey || !from) throw new Error('RESEND_API_KEY / INVITE_FROM_EMAIL missing');
  const link = `https://usenoni.app/ops/companies/${request.company_id}?tab=pay`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;color:#0f1720"><p style="white-space:pre-wrap">${esc(request.body)}</p><p><a href="${link}">Open ${esc(name)}'s creator pay</a></p></div>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [Deno.env.get('LEADS_TO_EMAIL') ?? DEFAULT_TO],
      subject: `Creator pay change requested: ${name}`,
      html,
    }),
  });
  if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return jsonResponse({ ok: true });
}

/**
 * A message in a creator's thread with Noni (trigger on public.noni_messages):
 * the creator's goes to the founders by email, Noni's answer pushes the creator.
 */
async function noniMessage(id: string): Promise<Response> {
  const admin = adminClient();
  const { data: message, error } = await admin
    .from('noni_messages')
    .select('id, creator_id, from_noni, body, welcome')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!message) return jsonResponse({ error: 'not found' }, 404);
  if (message.welcome) return jsonResponse({ ok: true, skipped: 'welcome' });
  const { data: creator } = await admin
    .from('profiles')
    .select('full_name, expo_push_token')
    .eq('id', message.creator_id)
    .maybeSingle();

  if (message.from_noni) {
    const token = creator?.expo_push_token as string | null | undefined;
    if (!token) return jsonResponse({ ok: true, pushed: 0 });
    await expoSend(
      admin,
      [{ to: token, title: 'Jake from Noni', body: String(message.body).slice(0, 160), sound: 'default', data: { event: 'noni_message', deep_link: `noni://creator/${NO_COMPANY}/noni` } }],
    );
    return jsonResponse({ ok: true, pushed: 1 });
  }

  const name = String(creator?.full_name ?? '').trim() || 'A creator';
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('INVITE_FROM_EMAIL');
  if (!apiKey || !from) throw new Error('RESEND_API_KEY / INVITE_FROM_EMAIL missing');
  const link = `https://usenoni.app/ops/messages?creator=${message.creator_id}`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;color:#0f1720"><p style="white-space:pre-wrap">${esc(message.body)}</p><p><a href="${link}">Answer ${esc(name)}</a></p></div>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [Deno.env.get('LEADS_TO_EMAIL') ?? DEFAULT_TO],
      subject: `${name} messaged Jake`,
      html,
    }),
  });
  if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return jsonResponse({ ok: true });
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  try {
    const secret = Deno.env.get('CRON_SECRET');
    if (!secret || req.headers.get('x-cron-secret') !== secret) {
      return jsonResponse({ error: 'unauthorized' }, 401);
    }
    const body = (await req.json().catch(() => null)) as { lead_id?: string; scout_request_id?: string; terms_request_id?: string; noni_message_id?: string } | null;
    if (body?.scout_request_id) return await scoutRequest(body.scout_request_id);
    if (body?.terms_request_id) return await termsRequest(body.terms_request_id);
    if (body?.noni_message_id) return await noniMessage(body.noni_message_id);
    if (!body?.lead_id) return jsonResponse({ error: 'lead_id required' }, 400);

    const admin = adminClient();
    const { data: lead, error } = await admin
      .from('leads')
      .select('id, kind, name, email, phone, company, website, message, source, created_at')
      .eq('id', body.lead_id)
      .maybeSingle();
    if (error) throw error;
    if (!lead) return jsonResponse({ error: 'not found' }, 404);

    const apiKey = Deno.env.get('RESEND_API_KEY');
    const from = Deno.env.get('INVITE_FROM_EMAIL');
    if (!apiKey || !from) throw new Error('RESEND_API_KEY / INVITE_FROM_EMAIL missing');

    const kind = String(lead.kind);
    const rows: [string, unknown][] = [
      ['Name', lead.name],
      ['Email', lead.email],
      ['Phone', lead.phone],
      ['Company', lead.company],
      [kind === 'creator' ? 'TikTok / Instagram' : 'Website', lead.website],
      [kind === 'call' ? 'Times that work' : kind === 'creator' ? 'Answers' : 'Message', lead.message],
      ['Form', lead.source ? `${kind} (${lead.source})` : kind],
    ];
    const html = `<table style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;border-collapse:collapse">${rows
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
      .map(
        ([k, v]) =>
          `<tr><td style="padding:4px 16px 4px 0;color:#6b7a8c;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:4px 0;color:#0f1720;white-space:pre-wrap">${esc(v)}</td></tr>`,
      )
      .join('')}</table><p style="font-family:system-ui,sans-serif;font-size:13px;color:#6b7a8c">Reply to this email to answer ${esc(lead.name)} directly.</p>`;

    const subject = (SUBJECT[kind] ?? SUBJECT.waitlist)(String(lead.name), (lead.company as string | null) || null);
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [Deno.env.get('LEADS_TO_EMAIL') ?? DEFAULT_TO],
        reply_to: String(lead.email),
        subject,
        html,
      }),
    });
    if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return jsonResponse({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('notify-lead failed:', message);
    return jsonResponse({ error: message }, 500);
  }
});
