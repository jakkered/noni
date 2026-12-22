import type { AnalyticsPost, ViewStatus } from './analytics-api';

type Post = Pick<AnalyticsPost, 'postUrl' | 'postUrls'>;

/** Only open the published post for the selected platform. Handles can change. */
export function postLinks(p: Post) {
  const tiktok = p.postUrls?.tiktok || p.postUrl || '';
  const instagram = p.postUrls?.instagram || p.postUrl || '';
  return {
    tiktok: /^https?:\/\/(?:[\w-]+\.)?tiktok\.com\//i.test(tiktok) ? tiktok : null,
    instagram: /^https?:\/\/(?:[\w-]+\.)?instagram\.com\//i.test(instagram) ? instagram : null,
  };
}

export function combinedStatus(statuses: AnalyticsPost['viewStatus']): ViewStatus {
  const values = Object.values(statuses ?? {});
  if (values.length && values.every((s) => s === 'unavailable')) return 'unavailable';
  return values.some((s) => s !== 'current') ? 'stale' : 'current';
}

export function viewCount(views: number, status?: ViewStatus, format = (n: number) => n.toLocaleString('en-US')): string {
  if (status === 'unavailable') return 'No data';
  return (status === 'stale' ? 'Last ' : '') + format(views);
}
