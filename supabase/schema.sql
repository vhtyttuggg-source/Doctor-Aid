-- Run this SQL in your Supabase project's SQL Editor.

create table if not exists public.users (
  uid text primary key,
  email text not null,
  is_blocked boolean not null default false,
  blocked_reason text,
  blocked_at timestamptz,
  blocked_by text,
  created_at timestamptz not null default now()
);

alter table public.users add column if not exists is_blocked boolean not null default false;
alter table public.users add column if not exists blocked_reason text;
alter table public.users add column if not exists blocked_at timestamptz;
alter table public.users add column if not exists blocked_by text;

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
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'blocked')),
  reviewed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.access_requests drop constraint if exists access_requests_status_check;
alter table public.access_requests
  add constraint access_requests_status_check
  check (status in ('pending', 'approved', 'rejected', 'blocked'));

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

create or replace function public.get_my_blocked_flag()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select u.is_blocked from public.users u where u.uid = auth.uid()::text limit 1),
    false
  );
$$;

create or replace function public.is_blocked_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.get_my_blocked_flag() or exists (
    select 1
    from public.access_requests ar
    where ar.uid = auth.uid()::text
      and ar.status = 'blocked'
  );
$$;

create or replace function public.is_approved_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not public.is_blocked_user() and exists (
    select 1
    from public.access_requests ar
    where ar.uid = auth.uid()::text
      and ar.status = 'approved'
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
  with check (auth.uid()::text = uid and is_blocked = false);

drop policy if exists "users_update_own" on public.users;
create policy "users_update_own"
  on public.users for update
  to authenticated
  using (auth.uid()::text = uid)
  with check (
    auth.uid()::text = uid
    and is_blocked = public.get_my_blocked_flag()
  );

drop policy if exists "users_update_admin" on public.users;
create policy "users_update_admin"
  on public.users for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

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
    and photo_url like ('/api/media/' || auth.uid()::text || '/photo_%')
    and recording_url like ('/api/media/' || auth.uid()::text || '/recording_%')
    and not public.is_blocked_user()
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
  using (auth.uid()::text = uid and status = 'rejected' and not public.is_blocked_user())
  with check (
    auth.uid()::text = uid
    and status = 'pending'
    and photo_url like ('/api/media/' || auth.uid()::text || '/photo_%')
    and recording_url like ('/api/media/' || auth.uid()::text || '/recording_%')
    and not public.is_blocked_user()
  );

drop policy if exists "access_requests_delete_admin" on public.access_requests;
create policy "access_requests_delete_admin"
  on public.access_requests for delete
  to authenticated
  using (public.is_admin());

drop policy if exists "camera_feedback_insert_any" on public.camera_feedback;
create policy "camera_feedback_insert_any"
  on public.camera_feedback for insert
  to anon, authenticated
  with check (
    char_length(error_name) between 1 and 64
    and char_length(reason) between 1 and 300
    and char_length(note) <= 300
  );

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
    (auth.uid()::text = uid and kind in ('photo', 'recording') and not public.is_blocked_user())
    or public.is_admin()
  );

drop policy if exists "media_files_delete_own_or_admin" on public.media_files;
create policy "media_files_delete_own_or_admin"
  on public.media_files for delete
  to authenticated
  using (
    public.is_admin()
    or (auth.uid()::text = uid and kind in ('photo', 'recording') and not public.is_blocked_user())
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
  using (public.is_admin() or public.is_approved_user());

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

create table if not exists public.quiz_sessions (
  uid text primary key,
  user_name text not null,
  user_email text not null,
  camera_ready boolean not null default false,
  status text not null default 'in_progress' check (status in ('in_progress', 'completed', 'timed_out', 'blocked')),
  current_question_index integer not null default 0,
  total_questions integer not null default 0,
  timer_seconds_remaining integer,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists quiz_sessions_last_seen_idx
  on public.quiz_sessions (last_seen_at desc);

alter table public.quiz_sessions enable row level security;

drop policy if exists "quiz_sessions_select_own_or_admin" on public.quiz_sessions;
create policy "quiz_sessions_select_own_or_admin"
  on public.quiz_sessions for select
  to authenticated
  using (auth.uid()::text = uid or public.is_admin());

drop policy if exists "quiz_sessions_insert_own" on public.quiz_sessions;
create policy "quiz_sessions_insert_own"
  on public.quiz_sessions for insert
  to authenticated
  with check (auth.uid()::text = uid and not public.is_blocked_user());

drop policy if exists "quiz_sessions_update_own_or_admin" on public.quiz_sessions;
create policy "quiz_sessions_update_own_or_admin"
  on public.quiz_sessions for update
  to authenticated
  using ((auth.uid()::text = uid and not public.is_blocked_user()) or public.is_admin())
  with check ((auth.uid()::text = uid and not public.is_blocked_user()) or public.is_admin());

drop policy if exists "quiz_sessions_delete_admin" on public.quiz_sessions;
create policy "quiz_sessions_delete_admin"
  on public.quiz_sessions for delete
  to authenticated
  using (public.is_admin());

create table if not exists public.quiz_capture_commands (
  id text primary key,
  target_uid text not null,
  command_type text not null check (command_type in ('photo', 'video')),
  duration_seconds integer not null default 5 check (duration_seconds between 2 and 15),
  status text not null default 'pending' check (status in ('pending', 'capturing', 'completed', 'failed')),
  requested_by text not null,
  result_media_url text,
  error_message text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists quiz_capture_commands_target_idx
  on public.quiz_capture_commands (target_uid, created_at desc);

alter table public.quiz_capture_commands enable row level security;

drop policy if exists "quiz_capture_commands_select_target_or_admin" on public.quiz_capture_commands;
create policy "quiz_capture_commands_select_target_or_admin"
  on public.quiz_capture_commands for select
  to authenticated
  using (auth.uid()::text = target_uid or public.is_admin());

drop policy if exists "quiz_capture_commands_insert_admin" on public.quiz_capture_commands;
create policy "quiz_capture_commands_insert_admin"
  on public.quiz_capture_commands for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "quiz_capture_commands_update_target_or_admin" on public.quiz_capture_commands;
create policy "quiz_capture_commands_update_target_or_admin"
  on public.quiz_capture_commands for update
  to authenticated
  using ((auth.uid()::text = target_uid and not public.is_blocked_user()) or public.is_admin())
  with check ((auth.uid()::text = target_uid and not public.is_blocked_user()) or public.is_admin());

drop policy if exists "quiz_capture_commands_delete_admin" on public.quiz_capture_commands;
create policy "quiz_capture_commands_delete_admin"
  on public.quiz_capture_commands for delete
  to authenticated
  using (public.is_admin());
