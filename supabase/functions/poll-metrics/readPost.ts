import { extractMetrics, type FetchedMetrics } from '../_shared/post-metrics.ts';

const ENDPOINT = 'https://api.upload-post.com/api/uploadposts/post-analytics';

type Lookup = {
  requestId: string;
  platform: string | null;
  postUrl: string | null;
  profile?: string | null;
};

type ResponseBody = Record<string, unknown> & {
  post?: { request_id?: string; profile_username?: string; platform_post_id?: string };
  platforms?: Record<string, { platform_post_id?: unknown; post_url?: string; post_metrics_error?: unknown }>;
  media?: { id?: unknown; permalink?: string }[];
};
type Get = (url: URL) => Promise<ResponseBody | null>;

function linkId(link: string | null | undefined, platform: string): string | null {
  if (typeof link !== 'string') return null;
  if (platform === 'tiktok') return link.match(/^https?:\/\/(?:www\.)?tiktok\.com\/@[^/]+\/(?:video|photo)\/(\d+)(?=[/?#]|$)/i)?.[1] ?? null;
  return link.match(/^https?:\/\/(?:www\.)?instagram\.com\/(?:p|reels?|tv)\/([\w-]+)(?=[/?#]|$)/i)?.[1] ?? null;
}

function nativeId(value: unknown): string | null {
  // TikTok IDs exceed Number.MAX_SAFE_INTEGER. Keep them as strings.
  return typeof value === 'string' && /^\d+$/.test(value) ? value : null;
}

// A request can lose its media ID. The connected profile's media list is
// only an ID lookup. Never match on captions, dates or list position.
async function instagramId(user: string, link: string, get: Get): Promise<string | null> {
  const url = new URL('media', ENDPOINT);
  url.search = new URLSearchParams({ platform: 'instagram', user, limit: '100' }).toString();
  const list = await get(url);
  if (!list || list.success === false || !Array.isArray(list.media)) return null;
  const matches = list.media.filter((m) => linkId(m?.permalink, 'instagram') === link);
  return matches.length === 1 ? nativeId(matches[0].id) : null;
}

// The provider embeds failures in HTTP 200 results. Never log its messages:
// they can include account names and post identifiers.
function reason(body: ResponseBody | null, platform: string): string {
  if (!body) return 'request unavailable';
  const entry = body.platforms?.[platform];
  if (!entry) return 'missing platform';
  const error = String(entry.post_metrics_error ?? '');
  if (/reconnect|reauth|token|expired|not (?:linked|connected|authorized)|no (?:linked|connected)|no .*account|unauthorized/i.test(error)) return 'connection required';
  if (/not found|does not exist|removed|deleted|cannot be loaded|unsupported get request|private|not (?:public|available|owned)|no (?:data|videos?)|could not find/i.test(error)) return 'post inaccessible';
  if (/permission|scope|access denied|forbidden/i.test(error)) return 'insufficient permissions';
  if (/limit|too many requests/i.test(error)) return 'rate limited';
  if (/draft|inbox|processing/i.test(error)) return 'not published';
  return error ? 'platform error' : 'no valid post views';
}

/** Never use a profile snapshot or another post to fill a missing platform reading. */
export async function readPost(
  { requestId, platform, postUrl, profile }: Lookup,
  get: Get,
  onFailure?: (reason: string) => void,
): Promise<FetchedMetrics | null> {
  if (platform !== 'tiktok' && platform !== 'instagram') return null;
  const fail = (message: string) => {
    onFailure?.(message);
    return null;
  };
  const url = new URL(`${ENDPOINT}/${encodeURIComponent(requestId)}`);
  url.searchParams.set('platform', platform);
  const body = await get(url);
  const entry = body?.platforms?.[platform];
  const owner = body?.post?.profile_username;
  const link = linkId(postUrl, platform);
  const returnedLink = linkId(entry?.post_url, platform);
  const id = nativeId(entry?.platform_post_id);
  if ((body?.post?.request_id && body.post.request_id !== requestId)
    || (profile && owner && profile !== owner)
    || (link && returnedLink && link !== returnedLink)
    || (platform === 'tiktok' && link && id && link !== id)) return fail('upload identity mismatch');
  const metrics = body && extractMetrics(body, platform);
  if (metrics) return metrics;

  // The request lookup can lose the post even while the platform still
  // knows it. Instagram permalinks carry shortcodes, never numeric media IDs.
  const user = profile || owner;
  if (!user) return fail('missing profile');
  // A stored Instagram ID may no longer be readable using the current
  // connection. Resolve the original permalink on that connection first.
  const resolved = platform === 'instagram' && link && profile ? await instagramId(profile, link, get) : null;
  const postId = platform === 'tiktok' ? link ?? id ?? returnedLink : resolved ?? id;
  if (!postId) return fail(`missing media ID, ${reason(body, platform)}`);
  const direct = new URL(ENDPOINT);
  direct.search = new URLSearchParams({ platform_post_id: postId, platform, user }).toString();
  const retry = await get(direct);
  const result = retry && extractMetrics(retry, platform);
  if (!retry || !result) return fail(`${reason(body, platform)}, retry: ${reason(retry, platform)}`);
  const retryLink = linkId(retry.platforms?.[platform]?.post_url, platform);
  const reportedId = retry.platforms?.[platform]?.platform_post_id ?? retry.post?.platform_post_id;
  if ((retry.post?.profile_username && retry.post.profile_username !== user)
    || (link && retryLink && link !== retryLink)
    || reportedId !== postId || (retry.post?.platform_post_id && retry.post.platform_post_id !== postId)) {
    return fail('retry identity mismatch');
  }
  return result;
}
