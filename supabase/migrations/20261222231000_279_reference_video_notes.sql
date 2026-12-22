-- A scheduler can start a reference post without the manager's phone.
-- Keep notes out of creator-readable listing data and commit them with the link.
create table public.listing_reference_notes (
  listing_id uuid not null references public.marketplace_listings(id) on delete cascade,
  url text not null,
  note text not null,
  updated_at timestamptz not null default now(),
  primary key (listing_id, url)
);

alter table public.listing_reference_notes enable row level security;
revoke all on public.listing_reference_notes from public, anon, authenticated;
grant select on public.listing_reference_notes to service_role;

create function public.clear_removed_reference_notes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.listing_reference_notes
  where listing_id = new.id and not (url = any(coalesce(new.post_formats, '{}'::text[])));
  return new;
end;
$$;
revoke execute on function public.clear_removed_reference_notes() from public, anon, authenticated;
create trigger clear_removed_reference_notes after update of post_formats on public.marketplace_listings
  for each row execute function public.clear_removed_reference_notes();

create function public.add_listing_reference(p_id uuid, p_formats text[], p_url text, p_note text)
returns text[] language plpgsql security definer set search_path = '' as $$
declare
  saved text[];
begin
  -- The existing function verifies the manager, company and allowed link formats.
  saved := public.set_listing_post_formats(p_id, p_formats);
  if p_url is null or p_url !~* '^https://' or not (p_url = any(saved)) then
    raise exception 'Could not save this link.';
  end if;
  -- An empty note deliberately clears an earlier instruction for the same URL.
  insert into public.listing_reference_notes(listing_id, url, note)
  values (p_id, p_url, left(trim(coalesce(p_note, '')), 1000))
  on conflict (listing_id, url) do update set note = excluded.note, updated_at = now();
  return saved;
end;
$$;
revoke execute on function public.add_listing_reference(uuid, text[], text, text) from public, anon;
grant execute on function public.add_listing_reference(uuid, text[], text, text) to authenticated;
