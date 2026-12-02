-- T4.2: close the badge-label check/insert race with a database invariant.
-- Labels are unique per account after trim + case folding; revoked rows count.
-- Historical empty labels remain exempt so the index cannot reject old rows.
-- If this migration finds existing duplicate non-empty labels, resolve those
-- duplicates first; no rows are deleted or rewritten here. Idempotent.

create unique index if not exists token_public_badges_user_label_unique
  on public.token_public_badges (user_id, lower(btrim(label)))
  where btrim(label) <> '';
