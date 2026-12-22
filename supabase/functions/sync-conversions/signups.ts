// One row containing the whole snapshot avoids truncating a history with
// many days at the Management API's result row limit.
export const SIGNUPS_QUERY = `
with daily as (
  select (u.created_at at time zone 'America/New_York')::date as day,
         count(*)::int as count
  from auth.users u
  where u.is_anonymous is not true
    and u.deleted_at is null
    and u.confirmed_at is not null
    and u.created_at <= now()
  group by 1
)
select coalesce(jsonb_agg(daily), '[]'::jsonb) as counts from daily`;

type SignupCount = { day: string; count: number };

/** A malformed response must never be applied as an empty or partial history. */
export function signupCounts(raw: unknown): SignupCount[] {
  const result = Array.isArray(raw) ? raw : (raw as { result?: unknown })?.result;
  if (!Array.isArray(result) || result.length !== 1 || !Array.isArray(result[0]?.counts)) {
    throw new Error('Invalid signup snapshot');
  }
  const seen = new Set<string>();
  return result[0].counts.map((row: SignupCount) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row?.day) || seen.has(row.day)
      || !Number.isSafeInteger(row.count) || row.count <= 0) {
      throw new Error('Invalid signup count');
    }
    seen.add(row.day);
    return { day: row.day, count: row.count };
  });
}
