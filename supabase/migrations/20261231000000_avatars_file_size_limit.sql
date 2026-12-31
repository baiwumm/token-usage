-- Keep the Storage boundary aligned with the browser and route limits for the
-- shared avatars bucket (user avatars 2 MiB, project logos 512 KiB).
-- Idempotent; existing buckets are tightened in place without touching objects.

update storage.buckets
set file_size_limit = 2097152
where id = 'avatars';
