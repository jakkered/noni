/** Caption only. Never put metadata into the cached transcript or video analysis. */
function instagramPost(url: string): { kind: string; code: string } | null {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || !/^(?:www\.|m\.)?instagram\.com$/i.test(u.hostname)) return null;
    const match = /^\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,32})\/?$/.exec(u.pathname);
    return match ? { kind: match[1] === 'reels' ? 'reel' : match[1], code: match[2] } : null;
  } catch {
    return null;
  }
}

function decode(value: string): string {
  const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return value.replace(/&(amp|quot|apos|lt|gt|nbsp|#x[\da-f]+|#\d+);/gi, (_, key: string) => {
    if (!key.startsWith('#')) return entities[key.toLowerCase()];
    const n = Number(key.slice(1).replace(/^x/i, '0x'));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

export function parseInstagramCaption(html: string, code: string): string | null {
  const meta = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,16000}>/gi)) {
    const property = /\bproperty=["'](og:url|og:title)["']/i.exec(tag)?.[1];
    const content = /\bcontent=(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (property && content) meta.set(property, decode(content[1] ?? content[2]));
  }
  if (instagramPost(meta.get('og:url') ?? '')?.code !== code) return null;
  // Do not use Instagram's boilerplate, author, engagement figures or hashtags as the topic.
  const caption = /\bon Instagram:\s*["“]([\s\S]+)["”]\s*$/i.exec(meta.get('og:title') ?? '')?.[1]?.trim();
  if (!caption || (caption.replace(/[#@]\S+|https?:\/\/\S+/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).length < 3) return null;
  return caption.slice(0, 2200);
}

export async function readInstagramCaption(link: string, get = fetch): Promise<string | null> {
  const post = instagramPost(link);
  if (!post) return null;
  try {
    const response = await get(`https://www.instagram.com/${post.kind}/${post.code}/`, {
      redirect: 'error',
      headers: { Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
      await response.body?.cancel();
      return null;
    }
    return parseInstagramCaption(await response.text(), post.code);
  } catch {
    return null;
  }
}
