-- Disposable Postgres only. The commerce migration expects these Supabase-owned schemas.
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users(id uuid primary key);
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text);
alter table storage.objects enable row level security;

-- This is an isolated CI stub; hosted Supabase creates the bucket through the Storage API.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('cookbook-releases','cookbook-releases',false,4194304,array['application/pdf']);
