-- Minimal contracts for a disposable PostgreSQL cluster only.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key, email text unique, invited_at timestamptz, email_confirmed_at timestamptz);
create table auth.sessions (id uuid primary key, user_id uuid references auth.users, not_after timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$
 select current_setting('request.jwt.claims', true)::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
 select (auth.jwt()->>'sub')::uuid
$$;
create schema storage;
create table storage.buckets (id text primary key,name text,public boolean);
create table storage.objects (bucket_id text references storage.buckets,name text);
alter table storage.objects enable row level security;
grant usage on schema auth, storage to authenticated;
grant select, insert on storage.objects to authenticated;
-- Mimic the broad grants found in existing projects.
alter default privileges in schema public grant execute on functions to anon, authenticated;
