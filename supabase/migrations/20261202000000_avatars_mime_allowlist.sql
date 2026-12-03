-- T4.2 / D3: the avatars bucket is public-read, so SVG must be rejected at
-- the storage boundary as well as in the browser upload path. Raster formats
-- match the application allowlist; existing objects are left untouched.
-- Idempotent: safe to replay on installations that already applied it.

update storage.buckets
set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp']
where id = 'avatars';
