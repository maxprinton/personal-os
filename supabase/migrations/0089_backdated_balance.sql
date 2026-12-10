-- Personal OS - 0089: backdated entries and the real balance (decided 6 Dec 2026).
-- Problem: an account's balance = its latest real balance + everything dated AFTER it. An expense, income or
-- transfer dated before that real balance was silently left out (a $20.70 transfer dated Dec 5 by a stale
-- date box, saved after the Dec 6 real balance, never moved money).
-- Now the app asks "was this already in that real balance?". "No" sets balance_at = the moment it was saved:
-- the entry keeps its real date for reports, but the balance math counts it from balance_at.
-- Empty balance_at = counted at occurred_at (as before). Undo / delete still work: a deleted row counts nowhere.
-- Additive and safe to run twice.

alter table public.transactions add column if not exists balance_at timestamptz;
alter table public.transfers    add column if not exists balance_at timestamptz;

comment on column public.transactions.balance_at is 'When set (and later than occurred_at), the balance counts this entry from here, not from occurred_at. Set when a backdated entry was NOT in the account''s real balance yet.';
comment on column public.transfers.balance_at    is 'When set (and later than occurred_at), the balance counts this transfer from here, not from occurred_at. Set when a backdated transfer was NOT in the accounts'' real balance yet.';

select table_name as checked, count(*)::text as found
from information_schema.columns
where table_schema = 'public' and column_name = 'balance_at' and table_name in ('transactions', 'transfers')
group by table_name;
