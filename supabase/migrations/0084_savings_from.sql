-- Personal OS - 0084: the day saving starts (decided 29 Nov 2026).
--   budget_settings.savings_from: work pay before this day gets no savings % (null = from the budget start).
--   Lets the budget start on 1 Dec with no saving and begin saving on 1 Jan, without changing the % later
--   (changing the % would also change what past payments set aside).
-- Additive and safe to run twice.

alter table public.budget_settings add column if not exists savings_from date;
