-- Run this SQL in your Supabase project's SQL Editor.

create table if not exists public.users (
  uid text primary key,
  email text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.admins (
  uid text primary key,
  email text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.access_requests (
  uid text primary key,
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (char_length(email) between 3 and 254),
  info text not null check (char_length(info) between 1 and 500),
  photo_url text not null check (char_length(photo_url) between 1 and 300),
  recording_url text not null check (char_length(recording_url) between 1 and 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists access_requests_created_at_idx
  on public.access_requests (created_at desc);

create table if not exists public.camera_feedback (
  id text primary key,
  error_name text not null,
  reason text not null check (char_length(reason) between 1 and 300),
  media_devices_available boolean not null default false,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists camera_feedback_created_at_idx
  on public.camera_feedback (created_at desc);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = auth.uid()
      and lower(u.email) in ('blankdweb@gmail.com', 'vhtyttuggg@gmail.com')
      and u.email_confirmed_at is not null
  ) or exists (
    select 1
    from public.admins a
    where a.uid = auth.uid()::text
  );
$$;

alter table public.users enable row level security;
alter table public.admins enable row level security;
alter table public.access_requests enable row level security;
alter table public.camera_feedback enable row level security;

drop policy if exists "users_select_own_or_admin" on public.users;
create policy "users_select_own_or_admin"
  on public.users for select
  to authenticated
  using (auth.uid()::text = uid or public.is_admin());

drop policy if exists "users_insert_own" on public.users;
create policy "users_insert_own"
  on public.users for insert
  to authenticated
  with check (auth.uid()::text = uid);

drop policy if exists "users_update_own" on public.users;
create policy "users_update_own"
  on public.users for update
  to authenticated
  using (auth.uid()::text = uid)
  with check (auth.uid()::text = uid);

drop policy if exists "admins_select_own_or_admin" on public.admins;
create policy "admins_select_own_or_admin"
  on public.admins for select
  to authenticated
  using (auth.uid()::text = uid or public.is_admin());

drop policy if exists "admins_insert_admin" on public.admins;
create policy "admins_insert_admin"
  on public.admins for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "admins_delete_admin" on public.admins;
create policy "admins_delete_admin"
  on public.admins for delete
  to authenticated
  using (public.is_admin());

drop policy if exists "access_requests_select_own_or_admin" on public.access_requests;
create policy "access_requests_select_own_or_admin"
  on public.access_requests for select
  to authenticated
  using (auth.uid()::text = uid or public.is_admin());

drop policy if exists "access_requests_insert_own" on public.access_requests;
create policy "access_requests_insert_own"
  on public.access_requests for insert
  to authenticated
  with check (
    auth.uid()::text = uid
    and status = 'pending'
    and reviewed_by is null
    and email = coalesce(auth.jwt() ->> 'email', email)
  );

drop policy if exists "access_requests_update_admin" on public.access_requests;
create policy "access_requests_update_admin"
  on public.access_requests for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "access_requests_update_resubmit" on public.access_requests;
create policy "access_requests_update_resubmit"
  on public.access_requests for update
  to authenticated
  using (auth.uid()::text = uid and status = 'rejected')
  with check (auth.uid()::text = uid and status = 'pending');

drop policy if exists "access_requests_delete_admin" on public.access_requests;
create policy "access_requests_delete_admin"
  on public.access_requests for delete
  to authenticated
  using (public.is_admin());

drop policy if exists "camera_feedback_insert_any" on public.camera_feedback;
create policy "camera_feedback_insert_any"
  on public.camera_feedback for insert
  to anon, authenticated
  with check (char_length(reason) between 1 and 300);

drop policy if exists "camera_feedback_select_admin" on public.camera_feedback;
create policy "camera_feedback_select_admin"
  on public.camera_feedback for select
  to authenticated
  using (public.is_admin());

create table if not exists public.media_files (
  id text primary key,
  uid text not null,
  kind text not null check (kind in ('photo', 'recording', 'sound')),
  filename text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 15728640),
  data_base64 text not null,
  created_at timestamptz not null default now(),
  unique (uid, filename)
);

create index if not exists media_files_created_at_idx
  on public.media_files (created_at desc);

alter table public.media_files enable row level security;

drop policy if exists "media_files_select_authorized" on public.media_files;
create policy "media_files_select_authorized"
  on public.media_files for select
  to authenticated
  using (auth.uid()::text = uid or kind = 'sound' or public.is_admin());

drop policy if exists "media_files_insert_own_or_admin" on public.media_files;
create policy "media_files_insert_own_or_admin"
  on public.media_files for insert
  to authenticated
  with check (
    (auth.uid()::text = uid and kind in ('photo', 'recording'))
    or public.is_admin()
  );

drop policy if exists "media_files_delete_own_or_admin" on public.media_files;
create policy "media_files_delete_own_or_admin"
  on public.media_files for delete
  to authenticated
  using (
    public.is_admin()
    or (auth.uid()::text = uid and kind in ('photo', 'recording'))
  );

create table if not exists public.quiz_configs (
  id text primary key,
  config jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.quiz_configs enable row level security;

drop policy if exists "quiz_configs_select_authenticated" on public.quiz_configs;
create policy "quiz_configs_select_authenticated"
  on public.quiz_configs for select
  to authenticated
  using (true);

drop policy if exists "quiz_configs_insert_admin" on public.quiz_configs;
create policy "quiz_configs_insert_admin"
  on public.quiz_configs for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "quiz_configs_update_admin" on public.quiz_configs;
create policy "quiz_configs_update_admin"
  on public.quiz_configs for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());
