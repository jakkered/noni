-- Older uploads and two feature records still use the previous name. Keep
-- the sources intact and apply the current spelling to future generation.
insert into public.brain_facts
  (company_id, entity_type, key, title, data, search_text, status, usage, freshness, extracted_by)
select c.id, 'glossary', 'inkbound-product-name', 'Inkbound',
  jsonb_build_object('term', 'Inkbound', 'written_form', 'Inkbound',
    'meaning', 'Current product name', 'pronunciation', '',
    'never_use', jsonb_build_array('FieldVision', 'Field Vision', 'FieldVisionAI'), 'internal_only', false),
  'Use Inkbound in creator posts.', 'inferred', 'context_only', 'durable', 'migration'
from public.companies c
where c.name = 'Inkbound AI'
  and exists (
    select 1 from public.brain_facts p
    where p.company_id = c.id and p.entity_type = 'product'
      and p.status = 'confirmed' and p.data->>'name' = 'Inkbound'
  )
  and not exists (
    select 1 from public.brain_facts g
    where g.company_id = c.id and g.entity_type = 'glossary' and g.key = 'inkbound-product-name'
  )
on conflict do nothing;
