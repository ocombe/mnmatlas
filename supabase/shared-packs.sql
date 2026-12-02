-- Shared marker packs (2026-12): a member shares their own marker notes of chosen types, on one zone or on all
-- zones, through a link. People who add the link see those markers on their map, read-only, and follow the
-- owner's changes: a new spot of a shared type joins the pack on its own.
--
-- Safe to run more than once. Nothing here changes, moves or deletes existing notes: user_notes keeps its table,
-- rows and policies. The packs only read the owner's notes through shared_pack_notes(), and only marker notes of
-- the pack's types; private notes on map markers ('<map>#private' rows) and labels or exits are never returned.
-- What a member added lives in their own notes row named '#shared-packs' (same owner-only policy as their notes).
begin;

create table if not exists public.shared_packs (
 id uuid primary key default gen_random_uuid(),
 owner uuid not null default auth.uid() references auth.users on delete cascade,
 owner_name text not null default '' check (char_length(owner_name)<=80),
 name text not null check (char_length(name) between 1 and 60),
 categories text[] not null check (cardinality(categories) between 1 and 60),
 zone text check (zone is null or zone ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists shared_packs_owner on public.shared_packs(owner);

-- The owner and their name come from the sign-in, never from the browser; names are cleaned like suggestions.
-- Banned accounts cannot share; each account keeps at most 20 packs.
create or replace function public.guard_shared_pack()
returns trigger language plpgsql security definer set search_path = '' as $$
declare kinds text[];
begin
 if auth.uid() is not null then
  if exists (select 1 from public.banned where user_id=auth.uid()) then raise exception 'This account cannot share markers.'; end if;
  if tg_op='INSERT' then
   new.owner=auth.uid();
   if (select count(*) from public.shared_packs where owner=auth.uid())>=20 then raise exception 'You can share up to 20 packs.'; end if;
  else
   new.owner=old.owner;
  end if;
  new.owner_name=left(coalesce(public.clean_text((select coalesce(i.identity_data->>'full_name',i.identity_data->>'name')
   from auth.identities i where i.user_id=auth.uid() and i.provider='discord' limit 1)),'Discord member'),80);
 end if;
 new.name=public.clean_text(new.name);
 select coalesce(array_agg(distinct k order by k),'{}') into kinds from (select public.clean_text(c) k from unnest(new.categories) c) s where k is not null and k<>'';
 if cardinality(kinds)<1 or exists (select 1 from unnest(kinds) k where char_length(k)>60) then raise exception 'Choose the types to share.'; end if;
 new.categories=kinds;
 if tg_op='INSERT' then new.created_at=now(); else new.id=old.id; new.created_at=old.created_at; end if;
 new.updated_at=now();
 return new;
end;
$$;
revoke all on function public.guard_shared_pack() from public,anon,authenticated;
drop trigger if exists shared_packs_guard on public.shared_packs;
create trigger shared_packs_guard before insert or update on public.shared_packs for each row execute function public.guard_shared_pack();

alter table public.shared_packs enable row level security;
drop policy if exists shared_packs_owner on public.shared_packs;
create policy shared_packs_owner on public.shared_packs for all to authenticated using (owner=auth.uid()) with check (owner=auth.uid());
revoke all on public.shared_packs from public,anon,authenticated;
grant select,delete on public.shared_packs to authenticated;
grant insert (name,categories,zone),update (name,categories,zone) on public.shared_packs to authenticated;
grant all on public.shared_packs to service_role;

-- The marker notes of a notes row that a pack shares: markers only (no labels or exits), of the pack's types.
create or replace function public.pack_markers(notes jsonb,kinds text[])
returns jsonb language sql immutable set search_path = '' as $$
 select coalesce(jsonb_agg(n),'[]'::jsonb) from (
  select n from jsonb_array_elements(case when jsonb_typeof(notes)='array' then notes else '[]'::jsonb end) n
  where jsonb_typeof(n)='object' and not n ? 'noteType' and n->>'category' = any(kinds) limit 2000) s;
$$;
revoke all on function public.pack_markers(jsonb,text[]) from public,anon,authenticated;

-- Anyone holding a link may read its pack, signed in or not (Olivier, 2026-12-02): visitors who are not signed in
-- keep the packs they added in their browser.
-- What a link shows before it is added: the pack's name, owner, types, zone and how many spots it has on each map.
-- p_maps lists the current notes rows of the atlas ('<map>-<revision>'), so older editions are not counted.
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

-- The markers of the added packs on one map (p_scope = '<map>-<revision>', p_map = '<map>'), with each pack's
-- current name. Packs that no longer exist are simply missing from the answer.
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

-- For the owner's share window: how many marker notes of each type they have, per map (current rows only).
create or replace function public.my_marker_types(p_maps text[])
returns table(map text,category text,spots integer) language sql stable security invoker set search_path = '' as $$
 select u.map,n->>'category',count(*)::int from public.user_notes u,jsonb_array_elements(u.notes) n
 where u.user_id=auth.uid() and u.map=any(p_maps[1:300]) and u.map !~ '#' and jsonb_typeof(n)='object' and not n ? 'noteType'
  and jsonb_typeof(n->'category')='string'
 group by 1,2;
$$;
revoke all on function public.my_marker_types(text[]) from public,anon,authenticated;
grant execute on function public.my_marker_types(text[]) to authenticated;

-- The owner's own links with how many accounts added each (counts only, never who).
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
