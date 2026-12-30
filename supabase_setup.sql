-- Jalankan seluruh skrip ini di Supabase SQL Editor.
-- Setiap akun hanya dapat membaca dan mengubah baris miliknya sendiri.

create table if not exists public.cosmic_user_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.cosmic_user_data enable row level security;

 drop policy if exists "Users can read own cosmic data" on public.cosmic_user_data;
create policy "Users can read own cosmic data"
  on public.cosmic_user_data
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

 drop policy if exists "Users can insert own cosmic data" on public.cosmic_user_data;
create policy "Users can insert own cosmic data"
  on public.cosmic_user_data
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

 drop policy if exists "Users can update own cosmic data" on public.cosmic_user_data;
create policy "Users can update own cosmic data"
  on public.cosmic_user_data
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.cosmic_user_data to authenticated;
