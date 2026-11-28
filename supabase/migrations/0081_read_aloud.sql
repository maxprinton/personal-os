-- Personal OS - 0081: Read aloud (BL-126).
-- Notes are read with natural voices: Kokoro (English) or Piper (Spanish) make MP3 files on the PC, one per
-- sentence, saved in the private "tts-audio" bucket so any device can play them; Edge Natural is a live
-- browser voice (no files). A phone that finds no audio asks the PC to make it (tts_requests).
-- Additive and safe to run twice.

-- Which engine and voice each language uses (shared by every device, so the phone looks for the same files)
create table if not exists public.tts_settings (
  user_id     uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  settings    jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

-- One saved audio file per sentence (hash = engine + voice + text)
create table if not exists public.tts_clips (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  hash            text not null,
  engine          text not null check (engine in ('kokoro', 'piper')),
  voice           text not null,
  path            text not null,
  duration        real not null default 0,
  bytes           integer not null default 0,
  chars           integer not null default 0,
  created_at      timestamptz not null default now(),
  last_played_at  timestamptz not null default now(),
  unique (user_id, hash)
);
create index if not exists tts_clips_played_idx on public.tts_clips (user_id, last_played_at);

-- "Make the audio for this note" (asked by the phone, done by the PC the next time Personal OS is open there)
create table if not exists public.tts_requests (
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  note_id       uuid not null references public.notes(id) on delete cascade,
  requested_at  timestamptz not null default now(),
  done_at       timestamptz,
  error         text,
  primary key (user_id, note_id)
);

-- Where you stopped in each note (continue on any device)
create table if not exists public.tts_progress (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  note_id     uuid not null references public.notes(id) on delete cascade,
  sentence    integer not null default 0,
  total       integer not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (user_id, note_id)
);

alter table public.tts_settings enable row level security;
alter table public.tts_clips enable row level security;
alter table public.tts_requests enable row level security;
alter table public.tts_progress enable row level security;
drop policy if exists "own rows" on public.tts_settings;
create policy "own rows" on public.tts_settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own rows" on public.tts_clips;
create policy "own rows" on public.tts_clips for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own rows" on public.tts_requests;
create policy "own rows" on public.tts_requests for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own rows" on public.tts_progress;
create policy "own rows" on public.tts_progress for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The audio files: private bucket, a folder per user, MP3 only, 5 MB per file (one sentence is ~50 KB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tts-audio', 'tts-audio', false, 5242880, array['audio/mpeg'])
on conflict (id) do nothing;

drop policy if exists "tts audio: read own" on storage.objects;
create policy "tts audio: read own" on storage.objects for select to authenticated
  using (bucket_id = 'tts-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "tts audio: add own" on storage.objects;
create policy "tts audio: add own" on storage.objects for insert to authenticated
  with check (bucket_id = 'tts-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "tts audio: change own" on storage.objects;
create policy "tts audio: change own" on storage.objects for update to authenticated
  using (bucket_id = 'tts-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "tts audio: delete own" on storage.objects;
create policy "tts audio: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'tts-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Test mission probe: a note was listened to (progress saved) after the mission was created
create or replace function public.tprobe_read_aloud(p_user uuid, p_since timestamptz)
returns boolean language sql stable set search_path to 'public' as $$
  select exists (select 1 from tts_progress where user_id = p_user and updated_at > p_since)
$$;
-- Probe: the PC made audio files after the mission was created
create or replace function public.tprobe_read_aloud_files(p_user uuid, p_since timestamptz)
returns boolean language sql stable set search_path to 'public' as $$
  select exists (select 1 from tts_clips where user_id = p_user and created_at > p_since)
$$;
revoke execute on function public.tprobe_read_aloud(uuid, timestamptz) from anon;
revoke execute on function public.tprobe_read_aloud_files(uuid, timestamptz) from anon;
