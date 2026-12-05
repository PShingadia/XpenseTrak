-- Xpense Trak: one-off Supabase setup (project "Momentum Coach", shared with Momentum and Milestone).
-- Run once: Supabase > SQL Editor > New query > paste all of this > Run. Safe to run more than once.
-- Creates, for Xpense Trak only (nothing of Momentum's or Milestone's is touched):
--   1. table xpense_docs     your records, readable and writable only by you (row level security)
--   2. bucket xpense         private file storage for original receipts: only you can read your files, and files
--                            can be added but never overwritten or deleted from the app (originals are kept)
--   3. xpense_usage          the daily count behind the "Read With Claude" limit

-- 1. records ---------------------------------------------------------------------------------------------------
create table if not exists public.xpense_docs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  col text not null check (col ~ '^[a-z]+$'),
  id text not null check (length(id) between 1 and 120),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, col, id)
);
alter table public.xpense_docs enable row level security;

drop policy if exists "xpense own rows: read" on public.xpense_docs;
drop policy if exists "xpense own rows: add" on public.xpense_docs;
drop policy if exists "xpense own rows: change" on public.xpense_docs;
drop policy if exists "xpense own rows: remove" on public.xpense_docs;
create policy "xpense own rows: read" on public.xpense_docs for select to authenticated using (user_id = auth.uid());
create policy "xpense own rows: add" on public.xpense_docs for insert to authenticated with check (user_id = auth.uid());
create policy "xpense own rows: change" on public.xpense_docs for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "xpense own rows: remove" on public.xpense_docs for delete to authenticated using (user_id = auth.uid());
revoke all on public.xpense_docs from anon;
-- the signed-in role needs table rights as well as the row rules above (newer projects don't grant them by default)
grant select, insert, update, delete on public.xpense_docs to authenticated;

-- 2. private receipt files --------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('xpense', 'xpense', false, 52428800, array['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- files live under <your user id>/<document id>.<ext>; you can add and read your own, nothing else
drop policy if exists "xpense files: read own" on storage.objects;
drop policy if exists "xpense files: add own" on storage.objects;
create policy "xpense files: read own" on storage.objects for select to authenticated
  using (bucket_id = 'xpense' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "xpense files: add own" on storage.objects for insert to authenticated
  with check (bucket_id = 'xpense' and (storage.foldername(name))[1] = auth.uid()::text);
-- deliberately no update or delete policy: an original can never be overwritten or removed from the app

-- 3. daily limit for Read With Claude ---------------------------------------------------------------------------
create table if not exists public.xpense_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  n int not null default 0,
  primary key (user_id, day)
);
alter table public.xpense_usage enable row level security;
drop policy if exists "xpense usage: read own" on public.xpense_usage;
create policy "xpense usage: read own" on public.xpense_usage for select to authenticated using (user_id = auth.uid());
grant select on public.xpense_usage to authenticated;

-- take one from today's allowance (London day); returns the new count, or -1 when the limit is reached
create or replace function public.xpense_take(p_limit int)
returns int language plpgsql security definer set search_path = public as $$
declare v int; d date := (now() at time zone 'Europe/London')::date;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into xpense_usage (user_id, day, n) values (auth.uid(), d, 1)
  on conflict (user_id, day) do update set n = xpense_usage.n + 1 where xpense_usage.n < least(greatest(p_limit, 1), 50)
  returning n into v;
  return coalesce(v, -1);
end $$;

-- give one back when Claude couldn't answer
create or replace function public.xpense_refund()
returns void language plpgsql security definer set search_path = public as $$
begin
  update xpense_usage set n = greatest(n - 1, 0)
  where user_id = auth.uid() and day = (now() at time zone 'Europe/London')::date;
end $$;

revoke all on function public.xpense_take(int) from public, anon;
revoke all on function public.xpense_refund() from public, anon;
grant execute on function public.xpense_take(int) to authenticated;
grant execute on function public.xpense_refund() to authenticated;
