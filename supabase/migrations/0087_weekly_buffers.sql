-- Personal OS - 0087: weekly buffers for protected items (BL-136 follow-up, 1 Dec 2026).
-- A protected block can have a weekly target (GYM: 4 of 5 days): a day without it is a "rest day" as long as the
-- target can still be reached. A protected project can be counted by the week (Channel: 7 h a week): a day without
-- it is fine while the hours left in its blocks this week can still reach the weekly minimum.
-- Only adds things and can be run twice. Paste it in Supabase → SQL Editor → Run.
alter table public.block_types add column if not exists weekly_target integer check (weekly_target is null or weekly_target between 1 and 7);
alter table public.life_projects add column if not exists protect_weekly boolean not null default false;

update public.block_types set weekly_target = 4 where name = 'GYM' and deleted_at is null and weekly_target is null;
update public.life_projects set protect_weekly = true where name = 'Channel + website' and deleted_at is null;
