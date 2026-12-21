create schema todo_private;
revoke all on schema todo_private from public, anon, authenticated;
create table todo_private.pairing (id boolean primary key default true check(id), device_key text not null default encode(extensions.gen_random_bytes(32),'hex'));
insert into todo_private.pairing default values;
create table todo_private.snapshots (revision bigint generated always as identity primary key, saved_at timestamptz not null default now(), payload jsonb not null);
alter table todo_private.pairing enable row level security;
alter table todo_private.snapshots enable row level security;
revoke all on all tables in schema todo_private from public, anon, authenticated;
create function todo_private.sync_device(device_token text, expected bigint, data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r bigint; result jsonb;
begin
 if not exists (select from todo_private.pairing where device_key=device_token) then raise insufficient_privilege; end if;
 if data is not null then
   if jsonb_typeof(data)<>'object' or octet_length(data::text)>2000000 then raise exception 'size or type'; end if;
   perform pg_advisory_xact_lock(422008);
   select coalesce(max(revision),0) into r from todo_private.snapshots;
   if expected is distinct from r then raise sqlstate 'PT409' using message='conflict'; end if;
   insert into todo_private.snapshots(payload) values(data) returning revision into r;
   delete from todo_private.snapshots where revision in (select revision from todo_private.snapshots order by revision desc offset 20);
   return jsonb_build_object('revision',r);
 end if;
 select jsonb_build_object('revision',revision,'data',payload) into result from todo_private.snapshots order by revision desc limit 1;
 return coalesce(result,'{"revision":0}'::jsonb);
end $$;
revoke all on function todo_private.sync_device(text,bigint,jsonb) from public,authenticated;
grant usage on schema todo_private to anon;
grant execute on function todo_private.sync_device(text,bigint,jsonb) to anon;
create function public.todo_sync(device_token text, expected bigint default null, data jsonb default null) returns jsonb language sql security invoker set search_path='' as $$ select todo_private.sync_device($1,$2,$3) $$;
revoke all on function public.todo_sync(text,bigint,jsonb) from public,authenticated;
grant execute on function public.todo_sync(text,bigint,jsonb) to anon;