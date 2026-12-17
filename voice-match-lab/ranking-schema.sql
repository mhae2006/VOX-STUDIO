-- VOICE MATCH LAB ranking backend. Run in a NEW Supabase project's SQL Editor.
begin;
create schema if not exists vml_private;
revoke all on schema vml_private from public, anon, authenticated;
create table if not exists vml_private.admin_config (
 singleton boolean primary key default true check(singleton),
 email text not null check(email=lower(email))
);
create table if not exists public.vml_rankings (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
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
alter table vml_private.admin_config enable row level security;
revoke all on public.vml_rankings from public,anon,authenticated;
revoke all on all tables in schema vml_private from public,anon,authenticated;
-- Identity is checked against server-owned auth records, not client metadata.
create or replace function vml_private.google_user() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users u join auth.identities i on i.user_id=u.id
 where u.id=auth.uid() and u.email_confirmed_at is not null
 and i.provider='google' and lower(i.identity_data->>'email')=lower(u.email));
$$;
create or replace function public.vml_is_admin() returns boolean
language sql stable security definer set search_path='' as $$
 select vml_private.google_user() and exists(select 1 from auth.users u
 join vml_private.admin_config c on lower(u.email)=c.email where u.id=auth.uid());
$$;
create or replace function public.vml_list(p_limit int default 30,p_offset int default 0,p_mine boolean default false)
returns table(id uuid,nickname text,title text,pitch smallint,style smallint,tone smallint,art smallint,score numeric,created_at timestamptz,can_delete boolean,engine text)
language sql stable security definer set search_path='' as $$
 select r.id,r.nickname,r.title,r.pitch,r.style,r.tone,r.art,r.score,r.created_at,
 coalesce(r.owner_id=auth.uid(),false) or public.vml_is_admin(),r.engine
 from public.vml_rankings r where not p_mine or r.owner_id=auth.uid()
 order by r.score desc,r.created_at asc,r.id limit greatest(1,least(50,coalesce(p_limit,30))) offset greatest(0,coalesce(p_offset,0));
$$;
create or replace function public.vml_publish(p_nickname text,p_title text,p_pitch int,p_style int,p_tone int,p_art int,p_reference text,p_imitation text)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid; a bytea; b bytea;
begin
 if auth.uid() is null or not vml_private.google_user() then raise exception 'Google login required' using errcode='42501'; end if;
 if p_reference is null or p_imitation is null or length(p_reference)>2880060 or length(p_imitation)>2880060 then raise exception 'Audio limit: 45 seconds each'; end if;
 a:=decode(p_reference,'base64'); b:=decode(p_imitation,'base64');
 if octet_length(a)<44 or octet_length(b)<44 or octet_length(a)>2160044 or octet_length(b)>2160044 or
 substring(a from 1 for 4)<>convert_to('RIFF','UTF8') or substring(b from 1 for 4)<>convert_to('RIFF','UTF8') or
 substring(a from 9 for 4)<>convert_to('WAVE','UTF8') or substring(b from 9 for 4)<>convert_to('WAVE','UTF8') then raise exception 'Invalid WAV'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vml:'||auth.uid()::text,0));
 if (select count(*) from public.vml_rankings where owner_id=auth.uid())>=10 then raise exception 'Maximum 10 entries per account'; end if;
 insert into public.vml_rankings(owner_id,nickname,title,pitch,style,tone,art)
 values(auth.uid(),btrim(p_nickname),btrim(p_title),p_pitch,p_style,p_tone,p_art) returning id into rid;
 insert into vml_private.clips values(rid,a,b);
 return rid;
end $$;
create or replace function public.vml_audio(p_id uuid,p_kind text) returns text
language sql stable security definer set search_path='' as $$
 select case when p_kind='A' then replace(encode(c.reference_wav,'base64'),chr(10),'') when p_kind='B' then replace(encode(c.imitation_wav,'base64'),chr(10),'') end
 from vml_private.clips c join public.vml_rankings r on r.id=c.ranking_id where r.id=p_id and p_kind in ('A','B');
$$;
create or replace function public.vml_delete(p_ids uuid[],p_all boolean default false) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if auth.uid() is null or not vml_private.google_user() then raise exception 'Login required' using errcode='42501'; end if;
 if p_all then
  if not public.vml_is_admin() then raise exception 'Administrator only' using errcode='42501'; end if;
  delete from public.vml_rankings;
 else
  if p_ids is null or cardinality(p_ids)=0 or cardinality(p_ids)>100 then raise exception 'Select 1–100 entries'; end if;
  if exists(select 1 from public.vml_rankings r where r.id=any(p_ids) and r.owner_id<>auth.uid()) and not public.vml_is_admin() then raise exception 'Only your own entries can be deleted' using errcode='42501'; end if;
  delete from public.vml_rankings r where r.id=any(p_ids) and (r.owner_id=auth.uid() or public.vml_is_admin());
 end if;
 get diagnostics n=row_count; return n;
end $$;
revoke all on function vml_private.google_user() from public,anon,authenticated;
revoke all on function public.vml_is_admin(),public.vml_list(int,int,boolean),public.vml_publish(text,text,int,int,int,int,text,text),public.vml_audio(uuid,text),public.vml_delete(uuid[],boolean) from public,anon,authenticated;
grant execute on function public.vml_list(int,int,boolean),public.vml_audio(uuid,text) to anon,authenticated;
grant execute on function public.vml_is_admin(),public.vml_publish(text,text,int,int,int,int,text,text),public.vml_delete(uuid[],boolean) to authenticated;
commit;
-- Set the single administrator privately in the SQL Editor:
-- insert into vml_private.admin_config(singleton,email) values(true,lower('YOUR_ADMIN_EMAIL')) on conflict(singleton) do update set email=excluded.email;
