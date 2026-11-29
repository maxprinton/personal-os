-- 0083_note_stats (BL-121, egress round 2, 28 Nov 2026)
-- Word count, open to-dos and links to other notes, computed inside the database so the app
-- no longer downloads every note's full text to show them. Optional raw preview (first N characters).
-- Safe to run twice.
create or replace function public.note_stats(p_user uuid, p_preview int default 0)
returns table(id uuid, words int, open_todos int, links text[], preview text)
language sql stable security invoker set search_path = public
as $$
  select n.id,
    (select count(*)::int from regexp_matches(regexp_replace(coalesce(n.content, ''), '<[^>]+>', ' ', 'g'), '[[:alnum:]][[:alnum:]''’-]*', 'g')) as words,
    (select count(*)::int from regexp_matches(coalesce(n.content, ''), '^\s*[-*+]\s+\[ \]\s', 'gn')) as open_todos,
    coalesce(array(select distinct lower(m[1]) from regexp_matches(coalesce(n.content, ''), '/notes/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi') m), '{}') as links,
    case when p_preview > 0 then left(coalesce(n.content, ''), p_preview) end as preview
  from public.notes n
  where n.user_id = p_user and n.deleted_at is null;
$$;

revoke execute on function public.note_stats(uuid, int) from public, anon;
grant execute on function public.note_stats(uuid, int) to authenticated, service_role;
