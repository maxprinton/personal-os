-- Personal OS - 0090: Teaching classes appear in the calendar automatically (BL-140)
--  · events.work_class_id   the class an event comes from (one event per class).
--  · work_classes trigger   adding / editing a class creates or updates its event; cancelling or deleting the class removes it
--                           (soft delete). Class times are the institute's (Venezuela, America/Caracas); the event is stored
--                           in UTC and the calendar shows it in your own time zone. Title: "Teaching · <group> · <Solicitud>".
--  · events lock            a linked event's title, dates, times and deletion can only change from Teaching
--                           ("This event comes from Teaching…"); its reminders and type can still change.
--  · backfill               the 119 events made by hand on 10 Dec 2026 (no link) are removed and every taught class gets a linked one.
-- Safe to run twice.

alter table public.events add column if not exists work_class_id uuid references public.work_classes(id) on delete set null;
create unique index if not exists events_work_class_id_key on public.events (work_class_id);

-- Create or refresh the event of one class (or remove it when the class is not "taught").
create or replace function public.work_class_event_sync(wc public.work_classes)
returns void language plpgsql security definer set search_path = public as $$
declare
  tz text;
  type_id uuid;
  s timestamptz;
  e timestamptz;
  who text;
begin
  perform set_config('app.work_sync', '1', true);
  if wc.status <> 'taught' then
    update public.events set deleted_at = now() where work_class_id = wc.id and deleted_at is null;
    perform set_config('app.work_sync', '', true);
    return;
  end if;
  select timezone into tz from public.user_settings where user_id = wc.user_id;
  tz := coalesce(tz, 'America/Guayaquil');
  select id into type_id from public.event_types where user_id = wc.user_id and name = 'Teaching' and deleted_at is null order by created_at limit 1;
  if type_id is null then
    insert into public.event_types (user_id, name, color) values (wc.user_id, 'Teaching', '#8b5cf6') returning id into type_id;
  end if;
  s := (wc.class_date + wc.start_time) at time zone 'America/Caracas';
  e := (case when wc.end_time <= wc.start_time then wc.class_date + 1 else wc.class_date end + wc.end_time) at time zone 'America/Caracas';
  who := nullif(btrim(coalesce(wc.requested_by, '')), '');
  insert into public.events (user_id, title, event_date, end_date, start_time, end_time, event_type_id, source, work_class_id)
  values (wc.user_id, 'Teaching · ' || btrim(wc.group_name) || coalesce(' · ' || who, ''),
          (s at time zone tz)::date, ((e - interval '1 second') at time zone tz)::date, s, e, type_id, 'web', wc.id)
  on conflict (work_class_id) do update
    set title = excluded.title, event_date = excluded.event_date, end_date = excluded.end_date,
        start_time = excluded.start_time, end_time = excluded.end_time,
        event_type_id = coalesce(public.events.event_type_id, excluded.event_type_id),
        deleted_at = null;
  perform set_config('app.work_sync', '', true);
end $$;

create or replace function public.work_classes_to_calendar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform set_config('app.work_sync', '1', true);
    update public.events set deleted_at = now() where work_class_id = old.id and deleted_at is null;
    perform set_config('app.work_sync', '', true);
    return old;
  end if;
  perform public.work_class_event_sync(new);
  return new;
end $$;

drop trigger if exists work_classes_to_calendar on public.work_classes;
create trigger work_classes_to_calendar after insert or update of class_date, start_time, end_time, group_name, requested_by, status
  on public.work_classes for each row execute function public.work_classes_to_calendar();
drop trigger if exists work_classes_to_calendar_delete on public.work_classes;
create trigger work_classes_to_calendar_delete before delete
  on public.work_classes for each row execute function public.work_classes_to_calendar();

-- Lock: a class's event changes only from Teaching.
create or replace function public.events_teaching_lock()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.work_class_id is null or coalesce(current_setting('app.work_sync', true), '') = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE'
     or new.title is distinct from old.title or new.event_date is distinct from old.event_date or new.end_date is distinct from old.end_date
     or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time
     or new.deleted_at is distinct from old.deleted_at or new.work_class_id is distinct from old.work_class_id then
    raise exception 'This event comes from Teaching. Change or delete the class in Teaching and the calendar follows.';
  end if;
  return new;
end $$;
drop trigger if exists events_teaching_lock on public.events;
create trigger events_teaching_lock before update or delete on public.events
  for each row execute function public.events_teaching_lock();

-- Backfill: drop the unlinked hand-made Teaching events of 10 Dec 2026, then link every class.
update public.events set deleted_at = now()
 where work_class_id is null and deleted_at is null and title like 'Teaching · %'
   and created_at >= '2026-12-10' and created_at < '2026-12-12';
do $$
declare r public.work_classes;
begin
  for r in select * from public.work_classes loop
    perform public.work_class_event_sync(r);
  end loop;
end $$;
