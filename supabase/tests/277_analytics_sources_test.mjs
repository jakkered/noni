// deno test --node-modules-dir=none --allow-read supabase/tests/277_analytics_sources_test.mjs
// All fixtures and both ends of the sync run in disposable, in-memory PostgreSQL.
/* global Deno */
// Deno resolves both registry protocols when running this test.
/* eslint-disable import/no-unresolved */
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { PGlite } from 'npm:@electric-sql/pglite@0.6.4';
/* eslint-enable import/no-unresolved */
import { SIGNUPS_QUERY, signupCounts } from '../functions/sync-conversions/signups.ts';

const company = '10000000-0000-0000-0000-000000000001';
const assignment = '20000000-0000-0000-0000-000000000001';
const creator = '30000000-0000-0000-0000-000000000001';
const migration = (name) => Deno.readTextFile(new URL('../migrations/' + name + '.sql', import.meta.url));

async function setup(db) {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users(created_at timestamptz, confirmed_at timestamptz default now(),
      is_anonymous bool default false, deleted_at timestamptz, raw_user_meta_data jsonb);
    create table companies(id uuid primary key);
    create table profiles(id uuid primary key);
    create table assignments(id uuid primary key, company_id uuid, creator_id uuid);
    create table content_tasks(id uuid primary key, company_id uuid);
    create table posts(id uuid primary key default gen_random_uuid(), assignment_id uuid, task_id uuid,
      platform text, provider_post_id text, post_url text, posted_at timestamptz, status text, metrics_checked_at timestamptz);
    create table attribution_links(company_id uuid, creator_id uuid, code text, assignment_id uuid, task_id uuid);
    create table creator_social_profiles(company_id uuid, creator_id uuid, upload_post_profile text);
    insert into companies values ('${company}');
    insert into profiles values ('${creator}');
    insert into assignments values ('${assignment}','${company}','${creator}');
    insert into attribution_links values ('${company}','${creator}','MAYA',null,null);
    insert into posts(assignment_id,platform,posted_at,status,provider_post_id) values
      ('${assignment}','tiktok','2025-01-01T00:30:00Z','posted','job'),
      ('${assignment}','instagram','2024-12-01T00:30:00Z','failed','job'),
      ('${assignment}','instagram','2024-11-01T00:30:00Z','pending','job');
    insert into creator_social_profiles values ('${company}','${creator}','owner');
  `);
  const schema = await migration('20260806140000_031_notifications_analytics');
  await db.exec(schema.slice(schema.indexOf('create table public.conversion_daily'), schema.indexOf('create index conversion_daily_company_day_idx')));
  const tracking = await migration('20261118180000_132_signup_tracking');
  await db.exec(tracking.split('-- Analytics gate')[0]);
  await db.exec('alter table company_signup_sources add column project_ref text, add column sync_paused bool default false, add column last_error text');
  await db.exec(await migration('20261204120000_219_conversions_from_first_post'));
  await db.exec(await migration('20261222170000_277_analytics_sources'));
  await db.exec(await migration('20261222231034_280_company_account_totals'));
}

Deno.test('New York accounts replace old company totals without changing revenue or assigning credit', async () => {
  const db = new PGlite();
  const query = async (sql) => (await db.query(sql)).rows;
  try {
    await setup(db);
    assertEquals(await query(`select company_posting_start('${company}')::text as day`), [{ day: '2024-12-31' }]);
    assertEquals(await query('select upload_post_profile from posts_due_for_metrics(80)'), [{ upload_post_profile: 'owner' }]);
    await db.exec('update posts set metrics_failed_at=now()');
    assertEquals(await query('select * from posts_due_for_metrics(80)'), []);

    await db.exec(`
      insert into company_signup_sources(company_id,token,project_ref) values ('${company}','test','demo');
      insert into signup_daily values ('${company}','2025-07-03','',22);
      insert into conversion_daily(company_id,creator_id,day,new_accounts,sales_cents) values
        ('${company}',null,'2025-07-03',22,4500), ('${company}','${creator}','2025-07-03',8,2100);
      insert into auth.users(created_at,raw_user_meta_data) values
        ('2025-01-01T04:59:59Z','{"referral_code":" Maya "}'), ('2025-01-01T05:00:00Z','{}'),
        ('2025-07-02T03:59:59Z','{}'), ('2025-07-02T04:00:00Z','{"promo_code":"MAYA"}');
      insert into auth.users(created_at,confirmed_at,is_anonymous,deleted_at) values
        ('2025-07-03T16:00:00Z',null,false,null),
        ('2025-07-03T16:00:00Z',now(),true,null),
        ('2025-07-03T16:00:00Z',now(),false,now());
    `);
    const rows = signupCounts(await query(SIGNUPS_QUERY)).sort((a, b) => a.day.localeCompare(b.day));
    assertEquals(rows.map((r) => r.day), ['2024-12-31', '2025-01-01', '2025-07-01', '2025-07-02']);
    assertEquals(rows.every((r) => !('code' in r)), true);
    const apply = (data, ref = 'demo') => db.query('select replace_signup_snapshot($1,$2,$3)', [company, ref, JSON.stringify(data)]);
    await apply(rows);
    await apply(rows);
    await assertRejects(() => apply([], 'wrong-project'));
    await assertRejects(() => apply([rows[0], rows[0]]));
    const totals = () => query(`select creator_id, sum(new_accounts)::int n, sum(sales_cents)::int sales
      from conversion_daily group by 1 order by 1 nulls first`);
    assertEquals(await totals(), [{ creator_id: null, n: 4, sales: 4500 }, { creator_id: creator, n: 0, sales: 2100 }]);
    assertEquals(await query("select new_accounts from conversion_daily where day='2025-07-03'"), [{ new_accounts: 0 }, { new_accounts: 0 }]);
    await apply([{...rows[0], code: 'legacy'}, {...rows[0], code: '', count: 2}]);
    assertEquals(await query('select code, count from signup_daily'), [{ code: '', count: 3 }]);
    await assertRejects(() => apply([{ ...rows[0], count: -1 }]));
    await assertRejects(() => db.query("select record_signups($1,$2,'events')", [company, JSON.stringify(rows)]));
    await apply([]);
    assertEquals(await totals(), [{ creator_id: null, n: 0, sales: 4500 }, { creator_id: creator, n: 0, sales: 2100 }]);
    await db.exec('update company_signup_sources set project_ref=null');
    const record = (data, mode) => db.query('select record_signups($1,$2,$3)', [company, JSON.stringify(data), mode]);
    await record([rows[0], rows[0]], 'history');
    await record([rows[0]], 'events');
    await assertRejects(() => record([], 'history'));
    assertEquals(await query('select code, count from signup_daily'), [{ code: '', count: 3 }]);
    assertEquals(await totals(), [{ creator_id: null, n: 3, sales: 4500 }, { creator_id: creator, n: 0, sales: 2100 }]);
  } finally {
    await db.close();
  }
});
