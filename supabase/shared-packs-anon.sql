-- Shared markers, 2026-12-02 follow-up: links also work for visitors who are not signed in.
-- Replaces the two read functions without the signed-in check and lets the anon role call them. They still return
-- only the marker notes of a pack's types to whoever has its id; the table, notes and owner tools stay as they were.
-- (shared-packs.sql already holds the same definitions, for a fresh setup.)
begin;
create or replace function public.shared_pack(p_id uuid,p_maps text[])
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id',p.id,'name',p.name,'owner_name',p.owner_name,'categories',to_jsonb(p.categories),'zone',p.zone,
  'mine',p.owner=auth.uid(),'updated_at',p.updated_at,
  'counts',coalesce((select jsonb_object_agg(u.map,jsonb_array_length(public.pack_markers(u.notes,p.categories)))
   from public.user_notes u where u.user_id=p.owner and u.map=any(p_maps[1:300]) and u.map !~ '#'
    and (p.zone is null or starts_with(u.map,p.zone||'-'))),'{}'::jsonb))
 from public.shared_packs p where p.id=p_id;
$$;
revoke all on function public.shared_pack(uuid,text[]) from public,anon,authenticated;
grant execute on function public.shared_pack(uuid,text[]) to anon,authenticated;
create or replace function public.shared_pack_notes(p_ids uuid[],p_map text,p_scope text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'owner_name',p.owner_name,'zone',p.zone,
  'notes',coalesce((select public.pack_markers(u.notes,p.categories) from public.user_notes u where u.user_id=p.owner and u.map=p_scope),'[]'::jsonb))),'[]'::jsonb)
 from public.shared_packs p
 where p.id=any(p_ids[1:30]) and p_scope !~ '#' and char_length(p_scope)<=160
  and starts_with(p_scope,p_map||'-') and (p.zone is null or p.zone=p_map);
$$;
revoke all on function public.shared_pack_notes(uuid[],text,text) from public,anon,authenticated;
grant execute on function public.shared_pack_notes(uuid[],text,text) to anon,authenticated;
commit;
