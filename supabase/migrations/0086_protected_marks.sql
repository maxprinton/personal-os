-- Personal OS - 0086: protected items ticked by hand + a block that counts for a project (BL-136 follow-up, 30 Nov 2026).
-- A protected project item can now be ticked by hand for a day (finished tasks still tick it by themselves), and
-- tasks finished inside a linked block (Counter → Family business) count for that project.
-- Only adds things and can be run twice. Paste it in Supabase → SQL Editor → Run.

create table if not exists public.protected_marks (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date        date not null,
  item_key    text not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, date, item_key)
);
alter table public.protected_marks enable row level security;
drop policy if exists "own rows" on public.protected_marks;
create policy "own rows" on public.protected_marks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.life_projects add column if not exists counts_block_type_id uuid references public.block_types(id) on delete set null;

-- Counter counts for Family business projects
update public.life_projects p
   set counts_block_type_id = b.id
  from public.block_types b
 where b.user_id = p.user_id and b.name = 'Counter' and b.deleted_at is null
   and p.name = 'Family business projects' and p.deleted_at is null and p.counts_block_type_id is null;
