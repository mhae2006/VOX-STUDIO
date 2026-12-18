-- VOICE MATCH LAB anonymous ranking backend. For a NEW Supabase project only.
begin;
create schema if not exists vml_private;
revoke all on schema vml_private from public, anon, authenticated;
create table if not exists public.vml_rankings (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid references auth.users(id) on delete cascade,
 nickname text not null check(char_length(nickname) between 1 and 30),
 title text not null check(char_length(title) between 1 and 80),
 pitch smallint not null check(pitch between 0 and 100),
 style smallint not null check(style between 0 and 100),
 tone smallint not null check(tone between 0 and 100),
 art smallint not null check(art between 0 and 100),
 score numeric(5,2) generated always as ((pitch+style+tone+art)/4.0) stored,
 engine text not null default '0.8' check(engine='0.8'),
 created_at timestamptz not null default now()
);
create index if not exists vml_rank_order on public.vml_rankings(score desc,created_at asc,id);
create index if not exists vml_rank_owner on public.vml_rankings(owner_id);
create table if not exists vml_private.clips (
 ranking_id uuid primary key references public.vml_rankings(id) on delete cascade,
 reference_wav bytea not null check(octet_length(reference_wav) between 44 and 2160044),
 imitation_wav bytea not null check(octet_length(imitation_wav) between 44 and 2160044)
);
alter table public.vml_rankings enable row level security;
alter table vml_private.clips enable row level security;
revoke all on public.vml_rankings from public,anon,authenticated;
revoke all on all tables in schema vml_private from public,anon,authenticated;
create extension if not exists pgcrypto with schema extensions;
create or replace function public.vml_audio(p_id uuid,p_kind text) returns text
language sql stable security definer set search_path='' as $$
 select case when p_kind='A' then replace(encode(c.reference_wav,'base64'),chr(10),'') when p_kind='B' then replace(encode(c.imitation_wav,'base64'),chr(10),'') end
 from vml_private.clips c join public.vml_rankings r on r.id=c.ranking_id where r.id=p_id and p_kind in ('A','B');
$$;
revoke all on function public.vml_audio(uuid,text) from public,anon,authenticated;
-- Password-based anonymous publishing. Secrets are stored separately in vml_private.
alter table public.vml_rankings alter column owner_id drop not null;
create table if not exists vml_private.delete_passwords (
 ranking_id uuid primary key references public.vml_rankings(id) on delete cascade,
 password_hash text not null
);
create table if not exists vml_private.master_password (
 singleton boolean primary key default true check(singleton), password_hash text not null
);
create table if not exists vml_private.delete_attempts (
 target text primary key, count integer not null, expires_at timestamptz not null
);
alter table vml_private.delete_passwords enable row level security;
alter table vml_private.master_password enable row level security;
alter table vml_private.delete_attempts enable row level security;
revoke all on schema vml_private from public,anon,authenticated;
revoke all on all tables in schema vml_private from public,anon,authenticated;
revoke all on public.vml_rankings from public,anon,authenticated;
-- Fixed time window, persisted failures (RPC returns status rather than raising on wrong password).
create or replace function vml_private.allow_delete_attempt(p_target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 insert into vml_private.delete_attempts as t(target,count,expires_at)
 values(p_target,1,clock_timestamp()+interval '5 minutes')
 on conflict(target) do update set
 count=case when t.expires_at<=clock_timestamp() then 1 else least(t.count+1,6) end,
 expires_at=case when t.expires_at<=clock_timestamp() then clock_timestamp()+interval '5 minutes' else t.expires_at end
 returning count into n;
 return n<=5;
end $$;
revoke all on function vml_private.allow_delete_attempt(text) from public,anon,authenticated;
create or replace function public.vml_list(p_limit int default 30,p_offset int default 0,p_mine boolean default false)
returns table(id uuid,nickname text,title text,pitch smallint,style smallint,tone smallint,art smallint,score numeric,created_at timestamptz,can_delete boolean,engine text)
language sql stable security definer set search_path='' as $$
 select r.id,r.nickname,r.title,r.pitch,r.style,r.tone,r.art,r.score,r.created_at,true,r.engine
 from public.vml_rankings r order by r.score desc,r.created_at asc,r.id
 limit greatest(1,least(50,coalesce(p_limit,30))) offset greatest(0,coalesce(p_offset,0));
$$;
create or replace function public.vml_publish_password(p_nickname text,p_title text,p_pitch int,p_style int,p_tone int,p_art int,p_reference text,p_imitation text,p_password text)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid; a bytea; b bytea;
begin
 if p_password is null or char_length(p_password)<6 or octet_length(p_password)>72 then raise exception 'Deletion password must be 6 characters or more, up to 72 bytes'; end if;
 if p_reference is null or p_imitation is null or length(p_reference)>2880060 or length(p_imitation)>2880060 then raise exception 'Audio limit: 45 seconds each'; end if;
 a:=decode(p_reference,'base64'); b:=decode(p_imitation,'base64');
 if octet_length(a)<44 or octet_length(b)<44 or octet_length(a)>2160044 or octet_length(b)>2160044 or
 substring(a from 1 for 4)<>convert_to('RIFF','UTF8') or substring(b from 1 for 4)<>convert_to('RIFF','UTF8') or
 substring(a from 9 for 4)<>convert_to('WAVE','UTF8') or substring(b from 9 for 4)<>convert_to('WAVE','UTF8') then raise exception 'Invalid WAV'; end if;

 perform pg_advisory_xact_lock(hashtextextended('vml:publish',0));
 if (select count(*) from public.vml_rankings)>=2000 or
 (select coalesce(sum(octet_length(reference_wav)::bigint+octet_length(imitation_wav)::bigint),0) from vml_private.clips)+octet_length(a)+octet_length(b)>314572800 then
 raise exception 'Ranking storage limit reached';
 end if;
 insert into public.vml_rankings(owner_id,nickname,title,pitch,style,tone,art)
 values(null,btrim(p_nickname),btrim(p_title),p_pitch,p_style,p_tone,p_art) returning id into rid;
 insert into vml_private.clips values(rid,a,b);
 insert into vml_private.delete_passwords values(rid,extensions.crypt(p_password,extensions.gen_salt('bf',10)));
 return rid;
end $$;
create or replace function public.vml_delete_password(p_ids uuid[],p_all boolean,p_password text,p_admin boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n integer; h text; target_key text;
begin
 if p_password is null or octet_length(p_password)>72 or char_length(p_password)<1 then return jsonb_build_object('status','invalid'); end if;
 if p_all is null or p_admin is null or (not p_all and (p_ids is null or cardinality(p_ids)=0 or cardinality(p_ids)>100 or array_position(p_ids,null) is not null)) then return jsonb_build_object('status','invalid'); end if;
 if p_admin then
  target_key:='admin';
  if not vml_private.allow_delete_attempt(target_key) then return jsonb_build_object('status','limited'); end if;
  select password_hash into h from vml_private.master_password where singleton;
 else
  if p_all or cardinality(p_ids)<>1 then return jsonb_build_object('status','invalid'); end if;
  target_key:='entry:'||p_ids[1]::text;
  select password_hash into h from vml_private.delete_passwords where ranking_id=p_ids[1];
  if h is null then return jsonb_build_object('status','invalid'); end if;
  if not vml_private.allow_delete_attempt(target_key) then return jsonb_build_object('status','limited'); end if;
 end if;
 if h is null or extensions.crypt(p_password,h)<>h then return jsonb_build_object('status','invalid'); end if;
 if p_all then
  delete from public.vml_rankings;
 else
  delete from public.vml_rankings where id=any(p_ids);
 end if;
 get diagnostics n=row_count;
 delete from vml_private.delete_attempts where target=target_key or target like 'entry:%' and (p_all or target=any(array(select 'entry:'||unnest(p_ids)::text)));
 return jsonb_build_object('status','ok','count',n);
end $$;
revoke all on function public.vml_publish_password(text,text,int,int,int,int,text,text,text),public.vml_delete_password(uuid[],boolean,text,boolean) from public,anon,authenticated;
grant execute on function public.vml_publish_password(text,text,int,int,int,int,text,text,text),public.vml_delete_password(uuid[],boolean,text,boolean) to anon,authenticated;
revoke all on function public.vml_list(int,int,boolean) from public,anon,authenticated;
grant execute on function public.vml_list(int,int,boolean),public.vml_audio(uuid,text) to anon,authenticated;
notify pgrst, 'reload schema';

commit;
-- Set master_password privately using a salted bcrypt hash generated outside the public repository.

-- Versioned hybrid/acoustic ranking upgrade. Non-destructive; old scores are retained.
begin;
alter table public.vml_rankings drop constraint if exists vml_rankings_engine_check;
alter table public.vml_rankings add constraint vml_rankings_engine_check check(engine in ('0.8','1.0-hybrid','1.0-acoustic'));
create index if not exists vml_rank_engine_order on public.vml_rankings(engine,score desc,created_at asc,id);
create or replace function public.vml_list(p_limit int default 30,p_offset int default 0,p_mine boolean default false)
returns table(id uuid,nickname text,title text,pitch smallint,style smallint,tone smallint,art smallint,score numeric,created_at timestamptz,can_delete boolean,engine text)
language sql stable security definer set search_path='' as $$
 select r.id,r.nickname,r.title,r.pitch,r.style,r.tone,r.art,r.score,r.created_at,true,r.engine
 from public.vml_rankings r where r.engine='0.8' order by r.score desc,r.created_at asc,r.id
 limit greatest(1,least(50,coalesce(p_limit,30))) offset greatest(0,coalesce(p_offset,0));
$$;
create or replace function public.vml_list_engine(p_engine text,p_limit int default 30,p_offset int default 0)
returns table(id uuid,nickname text,title text,pitch smallint,style smallint,tone smallint,art smallint,score numeric,created_at timestamptz,can_delete boolean,engine text)
language sql stable security definer set search_path='' as $$
 select r.id,r.nickname,r.title,r.pitch,r.style,r.tone,r.art,r.score,r.created_at,true,r.engine
 from public.vml_rankings r where r.engine=p_engine and p_engine in ('0.8','1.0-hybrid','1.0-acoustic') order by r.score desc,r.created_at asc,r.id
 limit greatest(1,least(50,coalesce(p_limit,30))) offset greatest(0,coalesce(p_offset,0));
$$;
create or replace function public.vml_publish_v10(p_nickname text,p_title text,p_pitch int,p_style int,p_tone int,p_art int,p_reference text,p_imitation text,p_password text,p_engine text)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid; a bytea; b bytea;
begin
 if p_engine is null or p_engine not in ('1.0-hybrid','1.0-acoustic') then raise exception 'Invalid analysis engine'; end if;
 if p_password is null or char_length(p_password)<6 or octet_length(p_password)>72 then raise exception 'Deletion password must be 6 characters or more, up to 72 bytes'; end if;
 if p_reference is null or p_imitation is null or length(p_reference)>2880060 or length(p_imitation)>2880060 then raise exception 'Audio limit: 45 seconds each'; end if;
 a:=decode(p_reference,'base64'); b:=decode(p_imitation,'base64');
 if octet_length(a)<44 or octet_length(b)<44 or octet_length(a)>2160044 or octet_length(b)>2160044 or
 substring(a from 1 for 4)<>convert_to('RIFF','UTF8') or substring(b from 1 for 4)<>convert_to('RIFF','UTF8') or
 substring(a from 9 for 4)<>convert_to('WAVE','UTF8') or substring(b from 9 for 4)<>convert_to('WAVE','UTF8') then raise exception 'Invalid WAV'; end if;

 perform pg_advisory_xact_lock(hashtextextended('vml:publish',0));
 if (select count(*) from public.vml_rankings)>=2000 or
 (select coalesce(sum(octet_length(reference_wav)::bigint+octet_length(imitation_wav)::bigint),0) from vml_private.clips)+octet_length(a)+octet_length(b)>314572800 then
 raise exception 'Ranking storage limit reached';
 end if;
 insert into public.vml_rankings(owner_id,nickname,title,pitch,style,tone,art,engine)
 values(null,btrim(p_nickname),btrim(p_title),p_pitch,p_style,p_tone,p_art,p_engine) returning id into rid;
 insert into vml_private.clips values(rid,a,b);
 insert into vml_private.delete_passwords values(rid,extensions.crypt(p_password,extensions.gen_salt('bf',10)));
 return rid;
end $$;

revoke all on function public.vml_list_engine(text,int,int),public.vml_publish_v10(text,text,int,int,int,int,text,text,text,text) from public,anon,authenticated;
grant execute on function public.vml_list_engine(text,int,int),public.vml_publish_v10(text,text,int,int,int,int,text,text,text,text) to anon,authenticated;
notify pgrst,'reload schema';

commit;

-- Retire legacy 0.8; only current 1.0 rankings can be created.
begin;
-- Retire the legacy 0.8 rankings; keep both current 1.0 modes.
select pg_advisory_xact_lock(hashtextextended('vml:publish',0));
lock table public.vml_rankings in access exclusive mode;
revoke all on function public.vml_publish_password(text,text,int,int,int,int,text,text,text) from public,anon,authenticated;
delete from vml_private.delete_attempts as attempts using public.vml_rankings as r where r.engine='0.8' and attempts.target='entry:'||r.id::text;
delete from public.vml_rankings where engine='0.8';
alter table public.vml_rankings alter column engine drop default;
alter table public.vml_rankings drop constraint if exists vml_rankings_engine_check;
alter table public.vml_rankings add constraint vml_rankings_engine_check check(engine in ('1.0-hybrid','1.0-acoustic'));
create or replace function public.vml_list_engine(p_engine text,p_limit int default 30,p_offset int default 0)
returns table(id uuid,nickname text,title text,pitch smallint,style smallint,tone smallint,art smallint,score numeric,created_at timestamptz,can_delete boolean,engine text)
language sql stable security definer set search_path='' as $$
 select r.id,r.nickname,r.title,r.pitch,r.style,r.tone,r.art,r.score,r.created_at,true,r.engine
 from public.vml_rankings r where r.engine=p_engine and p_engine in ('1.0-hybrid','1.0-acoustic') order by r.score desc,r.created_at asc,r.id
 limit greatest(1,least(50,coalesce(p_limit,30))) offset greatest(0,coalesce(p_offset,0));
$$;

revoke all on function public.vml_list_engine(text,int,int) from public,anon,authenticated;
grant execute on function public.vml_list_engine(text,int,int) to anon,authenticated;
notify pgrst,'reload schema';

commit;
