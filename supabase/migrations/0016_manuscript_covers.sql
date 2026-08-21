-- Cover images for manuscripts. Every competitor researched (Royal Road,
-- Wattpad, Webnovel, Tapas) shows cover art on its book cards; Inkwell's are
-- text-only right now. This adds the column and the Storage bucket policies;
-- see the DASHBOARD STEP comment below for the one thing that has to be
-- clicked rather than pasted.

alter table manuscripts add column if not exists cover_url text;

-- Storage bucket ------------------------------------------------------------
--
-- DASHBOARD STEP (can't be scripted from here): create a bucket named
-- "covers" via Storage -> New bucket in the Supabase dashboard, marked
-- Public. The INSERT below is the SQL-editor equivalent for anyone who'd
-- rather paste than click -- it's included because it usually works (the SQL
-- Editor runs as the postgres role, which has insert rights on
-- storage.buckets in a stock Supabase project), but if it errors with a
-- permissions message, use the dashboard button instead; either path lands
-- in the same place. The file-size / mime-type limits are set later, in
-- migration 0023 (an upsert, so it applies regardless of which path created
-- this row) -- don't rely on the client-side check in web/app.js alone.
insert into storage.buckets (id, name, public)
values ('covers', 'covers', true)
on conflict (id) do nothing;

-- Upload path convention the frontend writes to: `{writer_id}/{filename}`.
-- storage.foldername(name) splits the object path on '/' and returns it as
-- an array, so foldername(name)[1] is that leading writer_id segment --
-- this is the standard Supabase Storage RLS pattern for "users manage their
-- own folder", not a cross-table check, so none of the recursion risk noted
-- in CLAUDE.md (migrations 0005/0015) applies here.

-- Public bucket reads already bypass RLS via the /object/public/ endpoint
-- (what supabase.storage.from('covers').getPublicUrl() returns), but this
-- policy is included too so authenticated SELECT/list calls against
-- storage.objects behave the same way instead of silently returning nothing.
drop policy if exists "covers are publicly readable" on storage.objects;
create policy "covers are publicly readable"
  on storage.objects for select
  using (bucket_id = 'covers');

drop policy if exists "writers upload own covers" on storage.objects;
create policy "writers upload own covers"
  on storage.objects for insert
  with check (
    bucket_id = 'covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "writers update own covers" on storage.objects;
create policy "writers update own covers"
  on storage.objects for update
  using (
    bucket_id = 'covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "writers delete own covers" on storage.objects;
create policy "writers delete own covers"
  on storage.objects for delete
  using (
    bucket_id = 'covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
