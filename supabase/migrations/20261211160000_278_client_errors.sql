-- 278: errors the app hits on a phone, kept so a crash can be read without
-- a crash log from the phone. The app files a row (lib/error-log.ts) when
-- something throws; nobody reads the table from the app.

create table if not exists public.client_errors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  fatal boolean not null default false,
  message text not null check (char_length(message) <= 2000),
  stack text check (char_length(stack) <= 12000),
  -- Which screen, when the error was caught while drawing one.
  route text check (char_length(route) <= 300),
  platform text check (char_length(platform) <= 20),
  build text check (char_length(build) <= 40),
  runtime_version text check (char_length(runtime_version) <= 80),
  update_id text check (char_length(update_id) <= 80)
);
create index if not exists client_errors_created_idx on public.client_errors (created_at desc);

alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon, authenticated;
grant insert on public.client_errors to anon, authenticated;

drop policy if exists client_errors_insert on public.client_errors;
create policy client_errors_insert on public.client_errors
  for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid());
