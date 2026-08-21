-- 0016 created the public "covers" bucket but left its size/type limits as a
-- dashboard-only "consider also" step, so the only cap on cover uploads was
-- the client-side 5MB check in web/app.js -- trivially bypassed by calling
-- supabase.storage.from('covers').upload() directly. storage.buckets has
-- real columns for this (file_size_limit in bytes, allowed_mime_types), and
-- the Storage API enforces both server-side on every upload, so set them
-- here instead of relying on someone clicking through the dashboard.
--
-- Written as an upsert (not a plain update) so this is safe to run whether
-- or not 0016's insert already created the row on this database -- same
-- idempotency shape as 0016 itself.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'covers',
  'covers',
  true,
  5242880, -- 5 MiB, matching the MAX_BYTES check in web/app.js
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
