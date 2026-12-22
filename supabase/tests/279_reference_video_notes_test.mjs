// deno test --node-modules-dir=none --allow-read supabase/tests/279_reference_video_notes_test.mjs
/* global Deno */
/* eslint-disable import/no-unresolved */
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { PGlite } from 'npm:@electric-sql/pglite@0.6.4';
/* eslint-enable import/no-unresolved */

const migration = (file) => Deno.readTextFile(new URL('../migrations/' + file + '.sql', import.meta.url));
const company = '00000000-0000-0000-0000-000000000001';
const other = '00000000-0000-0000-0000-000000000002';
const link = 'https://www.instagram.com/reel/example/';

Deno.test('product glossary and private reference notes survive edits and failed saves', async () => {
  const db = new PGlite();
  const rows = async (sql) => (await db.query(sql)).rows;
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table companies(id uuid primary key, name text);
      insert into companies values ('${company}', 'Inkbound AI'), ('${other}', 'Another app');
      create table brain_facts(company_id uuid, entity_type text, key text, title text, data jsonb,
        search_text text, status text, usage text, freshness text, extracted_by text);
      insert into brain_facts(company_id, entity_type, status, data)
        select id, 'product', 'confirmed', '{"name":"Inkbound"}' from companies;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select gen_random_uuid() $$;
      create function current_company_id() returns uuid language sql as $$ select '${company}'::uuid $$;
      create function is_campaign_manager() returns bool language sql as $$ select true $$;
      create table marketplace_listings(id uuid primary key, company_id uuid, post_formats text[]);
      insert into marketplace_listings select id, id, '{}' from companies;
    `);
    await db.exec(await migration('20261208030000_243_format_links'));
    const glossary = await migration('20261222230000_278_inkbound_glossary');
    await db.exec(glossary);
    await db.exec(glossary);
    await db.exec(await migration('20261222231000_279_reference_video_notes'));
    assertEquals(await rows("select company_id, title from brain_facts where entity_type='glossary'"),
      [{ company_id: company, title: 'Inkbound' }]);
    const add = (note, url = link, id = company) =>
      db.query('select add_listing_reference($1, array[$2], $2, $3)', [id, url, note]);
    const notes = () => rows('select note from listing_reference_notes');
    await add('  Keep the hook  ');
    assertEquals(await notes(), [{ note: 'Keep the hook' }]);
    await add('Use the second clip');
    await assertRejects(() => add('Invalid', 'https://example.com/no'));
    await assertRejects(() => add('Wrong company', link, other));
    assertEquals(await notes(), [{ note: 'Use the second clip' }]);
    assertEquals(await rows("select has_table_privilege('authenticated','listing_reference_notes','select') as direct"),
      [{ direct: false }]);
    await add('');
    assertEquals(await notes(), [{ note: '' }]);
    await db.exec("update marketplace_listings set post_formats='{}'");
    assertEquals(await notes(), []);
  } finally {
    await db.close();
  }
});
