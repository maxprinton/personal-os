-- Personal OS - 0092: Urges add-on (BL-141, 18 Dec 2026).
-- A private log of urges: how strong, used or not, trigger, mood, what was done instead, whether it helped, a note.
-- Filled step by step from Telegram (/urge) or from the Urges page. A weekly limit and an evening check-in.
-- Neutral name on purpose: nothing here names a substance.
-- Only adds things and can be run twice. Paste it in Supabase → SQL Editor → Run.

create table if not exists public.urges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  happened_at timestamptz not null default now(),
  strength smallint check (strength between 1 and 10),
  used text check (used in ('yes', 'no', 'waiting')),
  trigger text,
  mood text,
  instead text,
  helped text check (helped in ('yes', 'a_bit', 'no')),
  note text,
  status text not null default 'draft' check (status in ('draft', 'done')),
  followup_at timestamptz,
  followup_sent_at timestamptz,
  source text not null default 'telegram' check (source in ('telegram', 'web', 'import')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists urges_user_time on public.urges (user_id, happened_at desc) where deleted_at is null;
create index if not exists urges_followup on public.urges (followup_at) where followup_sent_at is null and used = 'waiting';

create table if not exists public.urge_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  weekly_limit smallint check (weekly_limit is null or weekly_limit between 0 and 70),
  checkin_enabled boolean not null default true,
  checkin_time text not null default '21:00' check (checkin_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['urges', 'urge_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;
