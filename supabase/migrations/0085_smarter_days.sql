-- Personal OS - 0085: Smarter days (BL-136).
-- Day templates built from your own blocks (applied as one-day changes, the weekly pattern is never rewritten),
-- protected items, life projects with a weekly minimum, task estimates (S/M/L), the night review, the channel timer
-- and the Sunday plan. Only adds things and can be run twice. Paste it in Supabase → SQL Editor → Run.

-- Blocks: anchors (never moved by a re-plan, the only ones that remind), protected (saved first), a 5-minute version
alter table public.block_types add column if not exists is_anchor boolean not null default false;
alter table public.block_types add column if not exists is_protected boolean not null default false;
alter table public.block_types add column if not exists tiny_text text;

-- Life projects: rank, weekly minimum, goal line and the protected rule of the day
create table if not exists public.life_projects (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name                text not null check (length(trim(name)) > 0),
  color               text not null default '#6366f1',
  rank                integer not null default 1,
  weekly_min_minutes  integer not null default 0 check (weekly_min_minutes >= 0),
  goal                text,
  status              text not null default 'active' check (status in ('active', 'paused', 'done')),
  -- protected each day: 'tasks' = 1 L task or 3 others done; 'minutes' = timer minutes (protect_minutes)
  protect_rule        text check (protect_rule in ('tasks', 'minutes')),
  protect_minutes     integer check (protect_minutes is null or protect_minutes > 0),
  tiny_text           text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz
);
create index if not exists life_projects_user_idx on public.life_projects (user_id) where deleted_at is null;

alter table public.tasks add column if not exists project_id uuid references public.life_projects(id) on delete set null;
alter table public.tasks add column if not exists estimate text check (estimate in ('S', 'M', 'L'));
create index if not exists tasks_project_idx on public.tasks (project_id) where deleted_at is null;

-- Day templates: a whole day (range null) or a time range, blocks only
create table if not exists public.day_templates (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  kind         text not null default 'other' check (kind in ('covered', 'counter', 'low', 'other')),
  day_kind     text not null default 'any' check (day_kind in ('weekday', 'weekend', 'any')),
  range_start  time,
  range_end    time,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);
create index if not exists day_templates_user_idx on public.day_templates (user_id) where deleted_at is null;

create table if not exists public.day_template_blocks (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  template_id    uuid not null references public.day_templates(id) on delete cascade,
  block_type_id  uuid not null references public.block_types(id) on delete cascade,
  start_time     time not null,
  end_time       time not null,
  created_at     timestamptz not null default now()
);
create index if not exists day_template_blocks_tpl_idx on public.day_template_blocks (template_id);

-- Which template was applied to a day, from when, and how (the last row of a date is the current one)
create table if not exists public.day_applications (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date           date not null,
  template_id    uuid references public.day_templates(id) on delete set null,
  template_name  text not null,
  template_kind  text not null default 'other',
  from_minute    integer not null default 0,
  source         text not null default 'web',
  created_at     timestamptz not null default now()
);
create index if not exists day_applications_day_idx on public.day_applications (user_id, date, created_at desc);

-- The night review: a reviewed day (a day without a row is "not reviewed")
create table if not exists public.day_reviews (
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date         date not null,
  reviewed_at  timestamptz not null default now(),
  source       text not null default 'web',
  primary key (user_id, date)
);

-- Start/stop timer per project (the channel's 30 minutes)
create table if not exists public.project_timers (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id  uuid not null references public.life_projects(id) on delete cascade,
  date        date not null,
  started_at  timestamptz not null default now(),
  ended_at    timestamptz,
  minutes     integer
);
create index if not exists project_timers_day_idx on public.project_timers (user_id, date);

-- The week's priorities: suggested on Sunday, approved by you
create table if not exists public.weekly_plans (
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  week_start   date not null,
  plan         jsonb not null default '[]'::jsonb,
  approved_at  timestamptz,
  created_at   timestamptz not null default now(),
  primary key (user_id, week_start)
);

alter table public.user_settings add column if not exists days_v2 boolean not null default false;
alter table public.user_settings add column if not exists days_v2_since date;
alter table public.user_settings add column if not exists day_question_time time not null default '08:30';
alter table public.user_settings add column if not exists review_time time not null default '20:45';
alter table public.user_settings add column if not exists plan_time time not null default '09:00';

do $$
declare t text;
begin
  foreach t in array array['life_projects', 'day_templates', 'day_template_blocks', 'day_applications', 'day_reviews', 'project_timers', 'weekly_plans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

drop trigger if exists life_projects_updated_at on public.life_projects;
create trigger life_projects_updated_at before update on public.life_projects
  for each row execute function public.set_updated_at();
drop trigger if exists day_templates_updated_at on public.day_templates;
create trigger day_templates_updated_at before update on public.day_templates
  for each row execute function public.set_updated_at();
