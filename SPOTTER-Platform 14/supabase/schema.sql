-- SPOTTER production starter schema
-- Run this entire file in Supabase Dashboard -> SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.investigations (
  id uuid primary key default gen_random_uuid(),
  job_id uuid unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null default 'multimodal',
  risk_level text not null default 'uncertain' check (risk_level in ('low','medium','high','uncertain')),
  risk_score integer not null default 0 check (risk_score between 0 and 100),
  headline text not null default 'SPOTTER investigation',
  summary text not null default '',
  report jsonb not null default '{}'::jsonb,
  model_id text,
  created_at timestamptz not null default now()
);

alter table public.investigations add column if not exists job_id uuid;
create unique index if not exists investigations_job_id_unique_idx on public.investigations (job_id) where job_id is not null;

create index if not exists investigations_user_created_idx
  on public.investigations (user_id, created_at desc);

-- Long-running multimodal investigations run in Netlify Background Functions.
-- The browser can read only its own job status; reports live in investigations.
create table if not exists public.analysis_jobs (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','processing','completed','failed')),
  status_message text not null default 'Queued for secure analysis.',
  error_message text,
  model_id text,
  category text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists analysis_jobs_user_created_idx
  on public.analysis_jobs (user_id, created_at desc);
create index if not exists analysis_jobs_updated_idx
  on public.analysis_jobs (updated_at);

alter table public.analysis_jobs enable row level security;
drop policy if exists "Users can read their own SPOTTER analysis jobs" on public.analysis_jobs;
create policy "Users can read their own SPOTTER analysis jobs"
  on public.analysis_jobs for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can delete their own SPOTTER analysis jobs" on public.analysis_jobs;
create policy "Users can delete their own SPOTTER analysis jobs"
  on public.analysis_jobs for delete to authenticated
  using (auth.uid() = user_id);
grant select, delete on public.analysis_jobs to authenticated;
grant all on public.analysis_jobs to service_role;

alter table public.investigations enable row level security;

-- Users can read and delete only their own saved report summaries.
drop policy if exists "Users can read their own SPOTTER reports" on public.investigations;
create policy "Users can read their own SPOTTER reports"
  on public.investigations for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can delete their own SPOTTER reports" on public.investigations;
create policy "Users can delete their own SPOTTER reports"
  on public.investigations for delete to authenticated
  using (auth.uid() = user_id);

-- Per-account daily request caps. This table is intentionally not readable by clients.
create table if not exists public.spotter_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null default current_date,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, usage_date)
);
alter table public.spotter_usage enable row level security;

create or replace function public.claim_spotter_usage(p_user_id uuid, p_daily_limit integer default 15)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_count integer;
begin
  -- No daily limit (owner's choice). Requests are still counted.
  insert into public.spotter_usage (user_id, usage_date, request_count)
  values (p_user_id, current_date, 1)
  on conflict (user_id, usage_date)
  do update set request_count = public.spotter_usage.request_count + 1;
  return true;
end;
$$;

revoke all on function public.claim_spotter_usage(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_spotter_usage(uuid, integer) to service_role;
revoke all on public.spotter_usage from anon, authenticated;
grant select, delete on public.investigations to authenticated;
grant all on public.investigations to service_role;

-- Private temporary-evidence bucket. Each file is deleted after processing;
-- the Netlify scheduled cleanup removes abandoned uploads older than one hour.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'spotter-temp',
  'spotter-temp',
  false,
  20971520,
  array[
    'image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif',
    'audio/mpeg','audio/wav','audio/x-wav','audio/ogg','audio/webm','audio/mp4','audio/x-m4a','audio/aac','audio/flac',
    'video/mp4','video/mpeg','video/webm','video/quicktime','video/x-msvideo','video/3gpp',
    'application/pdf','text/plain'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = 20971520,
  allowed_mime_types = excluded.allowed_mime_types;

-- Uploads are allowed only inside the authenticated user's own UUID folder.
drop policy if exists "SPOTTER users upload to own temporary folder" on storage.objects;
create policy "SPOTTER users upload to own temporary folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'spotter-temp'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "SPOTTER users view own temporary files" on storage.objects;
create policy "SPOTTER users view own temporary files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'spotter-temp'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "SPOTTER users delete own temporary files" on storage.objects;
create policy "SPOTTER users delete own temporary files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'spotter-temp'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
