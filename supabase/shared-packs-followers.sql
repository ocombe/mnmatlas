-- Shared markers, 2026-12-02 follow-up: the owner's share window shows how many accounts added each link.
-- One function returns the owner's own links with that count, in place of reading the table directly, so the window
-- still makes two requests. Followers are the accounts whose '#shared-packs' row lists the link (on or off);
-- visitors who are not signed in keep their list in their browser and are not counted. Only counts are returned,
-- never who. Read only; nothing is changed.
begin;
create or replace function public.my_shared_packs()
returns table(id uuid,name text,categories text[],zone text,created_at timestamptz,updated_at timestamptz,followers integer)
language sql stable security definer set search_path = '' as $$
 select p.id,p.name,p.categories,p.zone,p.created_at,p.updated_at,
  (select count(*)::int from public.user_notes u where u.map='#shared-packs' and u.user_id<>p.owner and jsonb_typeof(u.notes)='array'
    and exists (select 1 from jsonb_array_elements(u.notes) s where jsonb_typeof(s)='object' and s->>'id'=p.id::text))
 from public.shared_packs p where p.owner=auth.uid() order by p.created_at;
$$;
revoke all on function public.my_shared_packs() from public,anon,authenticated;
grant execute on function public.my_shared_packs() to authenticated;
commit;
