-- Personal OS - 0088: no sleep block (BL-136 follow-up, 1 Dec 2026).
-- The night is the free time after the last block (21:00 or later) until the next morning's first block.
-- The last block of the day is "Wind down" (Dishes, Throw garbage); its start ring is the bedtime alarm.
-- Only adds things and can be run twice. Paste it in Supabase -> SQL Editor -> Run.
alter table public.block_types add column if not exists is_bedtime boolean not null default false;
