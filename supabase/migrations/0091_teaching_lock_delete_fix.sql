-- Personal OS - 0091: fix for 0090 (BL-140). Deleting a class in Teaching failed: after its event is removed, the database clears
-- events.work_class_id (on delete set null) and the lock refused that change. Now clearing the link of an already-removed event is allowed.
-- Safe to run twice.
create or replace function public.events_teaching_lock()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.work_class_id is null or coalesce(current_setting('app.work_sync', true), '') = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- deleting a class: its event is already removed, and the database then clears the link
  if tg_op = 'UPDATE' and old.deleted_at is not null and new.work_class_id is null
     and new.title is not distinct from old.title and new.deleted_at is not distinct from old.deleted_at then
    return new;
  end if;
  if tg_op = 'DELETE'
     or new.title is distinct from old.title or new.event_date is distinct from old.event_date or new.end_date is distinct from old.end_date
     or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time
     or new.deleted_at is distinct from old.deleted_at or new.work_class_id is distinct from old.work_class_id then
    raise exception 'This event comes from Teaching. Change or delete the class in Teaching and the calendar follows.';
  end if;
  return new;
end $$;
