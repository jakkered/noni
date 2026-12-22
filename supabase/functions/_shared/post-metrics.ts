// Reading one platform's numbers out of an Upload-Post post-analytics response.

export function asInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.max(0, Math.floor(n));
  }
  return 0;
}

export type FetchedMetrics = {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  /** Null when the platform does not report saves; distinct from zero. */
  saves: number | null;
};

export function extractMetrics(
  body: Record<string, unknown>,
  platform: string | null,
): FetchedMetrics | null {
  if (body.success === false || (platform !== 'instagram' && platform !== 'tiktok')) return null;
  const row = (body.platforms as Record<string, Record<string, unknown>> | undefined)?.[platform];
  if (!row || row.success === false || row.post_metrics_error || row.from_snapshot) return null;
  const metrics = (row.post_metrics ?? row.metrics) as Record<string, unknown> | undefined;
  if (!metrics || typeof metrics !== 'object') return null;

  // Only a platform's own post views. Reach, impressions, promoted totals
  // and Facebook crossposts can all differ from the app's view counter.
  const reported = metrics.views ?? (platform === 'tiktok' ? metrics.view_count : undefined);
  if (typeof reported !== 'number' && !(typeof reported === 'string' && /^\d+$/.test(reported.trim()))) return null;
  const views = Number(reported);
  if (!Number.isSafeInteger(views) || views < 0) return null;
  const saves = metrics.saves ?? metrics.saved_count;
  return {
    views,
    likes: asInt(metrics.likes ?? metrics.like_count),
    comments: asInt(metrics.comments ?? metrics.comment_count),
    shares: asInt(metrics.shares ?? metrics.shares_count ?? metrics.share_count),
    saves: saves == null ? null : asInt(saves),
  };
}
