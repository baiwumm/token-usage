-- Token Usage pre-migration preflight (docs/migration-recovery.md).
--
-- READ-ONLY by construction: a single PL/pgSQL DO block containing only SELECTs,
-- RAISE NOTICE / RAISE WARNING and (on BLOCK findings) RAISE EXCEPTION. It creates
-- no temp tables, runs no DDL and writes no business rows, so it is safe under
-- `psql` with `default_transaction_read_only=on` or a plain SQL Editor paste.
-- `supabase db query --read-only` rejects the DO block (it only allows
-- SELECT/WITH/VALUES/TABLE/SHOW/EXPLAIN), so scripts/admin/preflight-migrations.mjs
-- runs this file without --read-only (passing --yes instead).
--
-- Output channels:
--   - Every check emits `[PREFLIGHT PASS|INFO|WARN|BLOCK] <check_id> -- <detail>` as NOTICE
--     (visible in the SQL Editor "Notices" tab; `supabase db query` 3.4.0/3.8.0 does not
--     surface NOTICE messages, so CLI runs see only the exit code).
--   - Any BLOCK finding is collected and re-thrown at the end as one SQLSTATE P0001
--     exception listing every failing check_id + remediation anchor. CLI tools and
--     scripts therefore get a non-zero exit code, and SQL Editor shows a red error
--     even if Notices are collapsed.
--   - WARN and INFO findings never fail the run (operator review items).
--
-- No check prints secret material (no badge tokens, page tokens, device tokens or
-- password hashes).

do $preflight$
declare
  v_blocks text[] := '{}'::text[];
  v_warns text[] := '{}'::text[];
  v_blocks_len integer := 0;
  v_warns_len integer := 0;
  v_table_exists boolean;
  v_cols integer;
  v_cnt bigint;
  v_extra bigint;
  v_c1 bigint;
  v_c2 bigint;
  v_c3 bigint;
  v_maxlen bigint;
  v_rows bigint;
  v_tokens numeric;
  v_has_ledger boolean;
  v_ledger_count bigint := 0;
  v_ledger_max text;
  v_ledger_20261113000000 boolean := false;
  v_new_badge_model boolean := false;
  v_legacy_badges boolean := false;
  v_has_pk boolean;
  v_pk_cols text[];
  v_pk_5 constant text[] := array['user_id', 'device_id', 'hour_start', 'source', 'model'];
  v_pk_6 constant text[] := array['user_id', 'device_id', 'hour_start', 'source', 'model', 'project_key'];
  v_detail text;
  r record;
begin
  -- 0. Target identity (always PASS, helps catch wrong-project mistakes).
  raise notice '[PREFLIGHT INFO] env_target -- database=%, user=%, server_version=%, readonly=%',
    current_database(), current_user, current_setting('server_version'), current_setting('transaction_read_only');

  -- 1. Migration ledger presence and summary.
  v_has_ledger := to_regclass('supabase_migrations.schema_migrations') is not null;
  if v_has_ledger then
    execute 'select count(*), max(version) from supabase_migrations.schema_migrations'
      into v_ledger_count, v_ledger_max;
    execute 'select exists (select 1 from supabase_migrations.schema_migrations where version = ''20261113000000'')'
      into v_ledger_20261113000000;
    raise notice '[PREFLIGHT INFO] ledger_status -- applied_rows=%, max_version=% (cross-check against `supabase migration list --remote` before db push)',
      v_ledger_count, coalesce(v_ledger_max, '(none)');
  else
    v_detail := 'supabase_migrations.schema_migrations missing. db push treats remote history as empty and will try every local migration. Use SQL Editor incremental apply + `migration repair --status applied`, or backfill ledger per docs/migration-recovery.md §4 before db push.';
    v_warns := v_warns || v_detail;
    raise warning '[PREFLIGHT WARN] ledger_missing -- %', v_detail;
  end if;

  -- New vs legacy badge model detection.
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'token_public_badges' and column_name = 'token'
  ) into v_new_badge_model;
  if to_regclass('public.token_public_badge_settings') is not null then
    v_new_badge_model := true;
  end if;
  if to_regclass('public.token_public_badges') is not null and not v_new_badge_model then
    select exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'token_public_badges' and column_name = 'token_hash'
    ) into v_legacy_badges;
  end if;

  -- 2. Destructive replay guard for 20261113000000_token_public_badges_reset.sql.
  if v_new_badge_model and (not v_has_ledger or not v_ledger_20261113000000) then
    v_detail := 'badge_reset_replay_guard: new badge model is live but ledger does not record 20261113000000 as applied. Any `db push` / `--include-all` replay of 20261113000000_token_public_badges_reset.sql will DROP token_public_badges and destroy every badge and token. Backfill the ledger entry first (docs/migration-recovery.md §4.2): supabase migration repair --remote=<ref> --status applied 20261113000000 --yes (or SUPABASE_YES=1 for non-interactive shells; verify schema effect matches first).';
    v_blocks := v_blocks || v_detail;
    raise warning '[PREFLIGHT BLOCK] badge_reset_replay_guard -- %', v_detail;
  else
    raise notice '[PREFLIGHT PASS] badge_reset_replay_guard -- 20261113000000 recorded in ledger (or badge model not yet migrated)';
  end if;

  if v_legacy_badges and v_has_ledger and v_ledger_20261113000000 then
    v_detail := 'badge_reset_schema_drift: ledger records 20261113000000 applied, but token_public_badges still has legacy token_hash schema. Ledger and schema disagree; inspect migration history and converge manually (docs/migration-recovery.md §4.3). Do not db push.';
    v_blocks := v_blocks || v_detail;
    raise warning '[PREFLIGHT BLOCK] ledger_schema_drift -- %', v_detail;
  else
    raise notice '[PREFLIGHT PASS] ledger_schema_drift -- badge reset ledger/schema consistent';
  end if;

  if v_legacy_badges then
    raise warning '[PREFLIGHT WARN] badge_reset_legacy_pending -- legacy token_public_badges (token_hash) table is still present. First-time apply of 20261113000000 will DROP all legacy badges and revoke all existing badge URLs. Take a logical backup first and get explicit operator approval (docs/migration-recovery.md §5.1).';
    v_warns := v_warns || 'badge_reset_legacy_pending: first-time apply of 20261113000000 drops legacy badge tokens (backup + approval required).';
  end if;

  -- Ledger says incremental migrations applied, but schema effect missing -> db push skips them forever.
  if v_has_ledger and v_ledger_20261113000000 and to_regclass('public.token_public_badge_settings') is null then
    v_detail := 'ledger marks 20261113000000 applied but public.token_public_badge_settings is missing. Either 20261113000000 was run alone or history was repaired without applying 20261113000001 (docs/migration-recovery.md §4.3).';
    v_blocks := v_blocks || 'ledger_schema_drift (20261113000000->settings missing): ' || v_detail;
    raise warning '[PREFLIGHT BLOCK] ledger_schema_drift -- %', v_detail;
  end if;
  if v_has_ledger then
    perform 1;
    execute 'select exists (select 1 from supabase_migrations.schema_migrations where version = ''20261103000000'')'
      into v_table_exists;
    if v_table_exists and to_regclass('public.token_usage_hourly') is not null then
      select count(*) into v_cols from information_schema.columns
        where table_schema = 'public' and table_name = 'token_usage_hourly' and column_name = 'project_key';
      if v_cols = 0 then
        v_detail := 'ledger marks 20261103000000 (project_key PK) applied, but column project_key does not exist on token_usage_hourly. `db push` will skip it. Reconcile ledger with `migration repair --status reverted 20261103000000` after verifying schema, then push (docs/migration-recovery.md §4.3).';
        v_blocks := v_blocks || 'ledger_schema_drift (20261103000000->project_key missing): ' || v_detail;
        raise warning '[PREFLIGHT BLOCK] ledger_schema_drift -- %', v_detail;
      end if;
    end if;
    execute 'select exists (select 1 from supabase_migrations.schema_migrations where version = ''20261202000001'')'
      into v_table_exists;
    if v_table_exists and to_regclass('public.token_public_badges') is not null then
      if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'token_public_badges_user_label_unique') then
        v_detail := 'ledger marks 20261202000001 applied, but index token_public_badges_user_label_unique is missing. `db push` will skip it. See docs/migration-recovery.md §4.3.';
        v_blocks := v_blocks || 'ledger_schema_drift (20261202000001->unique index missing): ' || v_detail;
        raise warning '[PREFLIGHT BLOCK] ledger_schema_drift -- %', v_detail;
      end if;
    end if;
  end if;

  -- 3. token_usage_hourly primary key / partial-failure state (20261103000000).
  if to_regclass('public.token_usage_hourly') is null then
    raise notice '[PREFLIGHT PASS] hourly_pk_state -- token_usage_hourly not created yet (pre-bootstrap)';
  else
    select coalesce((select array_agg(a.attname::text order by u.ord)
                     from pg_index i
                     join lateral unnest(i.indkey) with ordinality as u(attnum, ord) on true
                     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = u.attnum
                     where i.indrelid = 'public.token_usage_hourly'::regclass and i.indisprimary), '{}'::text[])
      into v_pk_cols;
    v_has_pk := coalesce(array_length(v_pk_cols, 1), 0) > 0;

    execute 'select count(*), coalesce(sum(total_tokens), 0) from public.token_usage_hourly'
      into v_rows, v_tokens;
    raise notice '[PREFLIGHT INFO] hourly_baseline -- row_count=%, total_tokens_sum=% (record before and after 20261103000000; both must stay identical)',
      v_rows, v_tokens;

    -- Orphan non-constraint index occupying the name token_usage_hourly_pkey (causes 42P07 on retry).
    if exists (
      select 1 from pg_indexes
      where schemaname = 'public' and tablename = 'token_usage_hourly' and indexname = 'token_usage_hourly_pkey'
    ) and not exists (
      select 1 from pg_constraint
      where conrelid = 'public.token_usage_hourly'::regclass and conname = 'token_usage_hourly_pkey'
    ) then
      v_detail := 'hourly_pk_state: an index named token_usage_hourly_pkey exists but does NOT back a constraint (orphan from partial/restore work). `add primary key` will fail with SQLSTATE 42P07 (relation "token_usage_hourly_pkey" already exists). Drop only after confirming pg_constraint has no matching row (docs/migration-recovery.md §5.4).';
      v_blocks := v_blocks || v_detail;
      raise warning '[PREFLIGHT BLOCK] hourly_pk_state -- %', v_detail;
    elsif not v_has_pk then
      v_detail := format('hourly_pk_state: token_usage_hourly has NO primary key (likely interrupted 20261103000000 after drop constraint). Re-running via db push / SQL Editor will fail on `drop constraint token_usage_hourly_pkey` (42704). Restore PK + backfill ledger per docs/migration-recovery.md §5.4.');
      v_blocks := v_blocks || v_detail;
      raise warning '[PREFLIGHT BLOCK] hourly_pk_state -- %', v_detail;
    elsif v_pk_cols = v_pk_5 then
      -- Pre-v2 5-column PK is healthy; if project_key was partially added, check its NULLs.
      select count(*) into v_cols from information_schema.columns
        where table_schema = 'public' and table_name = 'token_usage_hourly' and column_name = 'project_key';
      if v_cols > 0 then
        execute 'select count(*) from public.token_usage_hourly where project_key is null' into v_cnt;
        if v_cnt > 0 then
          v_detail := format('hourly_pk_state: project_key exists but has %s NULL rows; add primary key will fail with SQLSTATE 23502. Backfill `update public.token_usage_hourly set project_key = '''' where project_key is null` then converge (docs/migration-recovery.md §5.4).', v_cnt);
          v_blocks := v_blocks || v_detail;
          raise warning '[PREFLIGHT BLOCK] hourly_pk_state -- %', v_detail;
        else
          raise notice '[PREFLIGHT WARN] hourly_pk_state -- project_key column exists while PK is still 5 columns (interrupted or manual apply). Atomic db push replay converges cleanly once ledger/preflight allow it.';
          v_warns := v_warns || 'hourly_pk_state: project_key present with 5-col PK (non-atomic partial apply).';
        end if;
      else
        raise notice '[PREFLIGHT PASS] hourly_pk_state -- 5-column PK (20261103000000 not yet applied, safe to apply)';
      end if;
    elsif v_pk_cols = v_pk_6 then
      raise notice '[PREFLIGHT PASS] hourly_pk_state -- 6-column PK already includes project_key';
    else
      v_detail := format('hourly_pk_state: unexpected primary key columns (%s). Neither expected 5-column nor 6-column key; do NOT auto-drop. Inspect per docs/migration-recovery.md §5.4.', array_to_string(v_pk_cols, ','));
      v_blocks := v_blocks || v_detail;
      raise warning '[PREFLIGHT BLOCK] hourly_pk_state -- %', v_detail;
    end if;
  end if;

  -- 4. Devices partial unique indexes (20261024000000) — only relevant if index missing.
  if to_regclass('public.token_devices') is not null then
    if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'token_devices_machine_unique') then
      select count(*), coalesce(sum(c - 1), 0) into v_cnt, v_extra from (
        select user_id, machine_id, count(*) as c
        from public.token_devices
        where revoked_at is null and machine_id is not null
        group by user_id, machine_id having count(*) > 1
      ) d;
      if v_cnt > 0 then
        v_detail := format('devices_machine_unique: %s duplicate active (user_id, machine_id) groups (%s excess rows) block token_devices_machine_unique with SQLSTATE 23505. Converge manually (revoke/rename duplicates, never delete usage history blindly; docs/migration-recovery.md §5.6).', v_cnt, v_extra);
        v_blocks := v_blocks || v_detail;
        raise warning '[PREFLIGHT BLOCK] devices_machine_unique -- %', v_detail;
      end if;
    end if;
    if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'token_devices_active_unique') then
      select count(*), coalesce(sum(c - 1), 0) into v_cnt, v_extra from (
        select user_id, platform, device_name, count(*) as c
        from public.token_devices
        where revoked_at is null and platform is not null
        group by user_id, platform, device_name having count(*) > 1
      ) d;
      if v_cnt > 0 then
        v_detail := format('devices_active_unique: %s duplicate active (user_id, platform, device_name) groups (%s excess rows) block token_devices_active_unique with SQLSTATE 23505 (docs/migration-recovery.md §5.6).', v_cnt, v_extra);
        v_blocks := v_blocks || v_detail;
        raise warning '[PREFLIGHT BLOCK] devices_active_unique -- %', v_detail;
      end if;
    end if;
  end if;

  -- 5. Legacy token_last4 CHECK (20261101000000) — only if constraint absent.
  if to_regclass('public.token_public_badges') is not null then
    select count(*) into v_cols from information_schema.columns
      where table_schema = 'public' and table_name = 'token_public_badges' and column_name = 'token_last4';
    if v_cols > 0 and not exists (
      select 1 from pg_constraint
      where conrelid = 'public.token_public_badges'::regclass and conname = 'token_public_badges_token_last4_check'
    ) then
      select count(*) into v_cnt from public.token_public_badges
        where token_last4 is not null and char_length(token_last4) <> 4;
      if v_cnt > 0 then
        v_detail := format('badge_token_last4_length: %s rows have token_last4 not NULL and length <> 4 (20261101000000 fails SQLSTATE 23514). Set token_last4 = NULL for rows without valid 4-char suffix or fix suffix explicitly (docs/migration-recovery.md §5.6).', v_cnt);
        v_blocks := v_blocks || v_detail;
        raise warning '[PREFLIGHT BLOCK] badge_token_last4_length -- %', v_detail;
      else
        raise notice '[PREFLIGHT PASS] badge_token_last4_length -- no invalid token_last4 rows';
      end if;
    end if;
  end if;

  -- 6. display_name tightened to 30 chars (20261114000000, SQLSTATE 23514).
  if to_regclass('public.token_public_badge_settings') is not null then
    if exists (
      select 1 from pg_constraint
      where conrelid = 'public.token_public_badge_settings'::regclass
        and conname = 'token_public_badge_settings_display_name_check'
        and position('char_length(display_name) <= 30' in pg_get_constraintdef(oid)) > 0
    ) then
      raise notice '[PREFLIGHT PASS] badge_display_name_length -- <=30 CHECK already enforced';
    else
      select count(*), coalesce(max(char_length(display_name)), 0) into v_cnt, v_maxlen
        from public.token_public_badge_settings where char_length(display_name) > 30;
      if v_cnt > 0 then
        v_detail := format('badge_display_name_length: %s rows have display_name longer than 30 chars (max=%s). 20261114000000 fails with SQLSTATE 23514 after dropping the old CHECK (rolled back atomically by db push). Review rows and shorten only with operator confirmation (docs/migration-recovery.md §5.2).', v_cnt, v_maxlen);
        v_blocks := v_blocks || v_detail;
        raise warning '[PREFLIGHT BLOCK] badge_display_name_length -- %', v_detail;
      else
        raise notice '[PREFLIGHT PASS] badge_display_name_length -- all display_name values <= 30 chars';
      end if;
    end if;
  end if;

  -- 7. label tightened to 20 chars (20261114000001, SQLSTATE 23514).
  if to_regclass('public.token_public_badges') is not null then
    select count(*) into v_cols from information_schema.columns
      where table_schema = 'public' and table_name = 'token_public_badges' and column_name = 'label';
    if v_cols > 0 then
      if exists (
        select 1 from pg_constraint
        where conrelid = 'public.token_public_badges'::regclass
          and conname = 'token_public_badges_label_check'
          and position('char_length(label) <= 20' in pg_get_constraintdef(oid)) > 0
      ) then
        raise notice '[PREFLIGHT PASS] badge_label_length -- <=20 CHECK already enforced';
      else
        select count(*), coalesce(max(char_length(label)), 0) into v_cnt, v_maxlen
          from public.token_public_badges where char_length(label) > 20;
        if v_cnt > 0 then
          v_detail := format('badge_label_length: %s rows have label longer than 20 chars (max=%s). 20261114000001 fails with SQLSTATE 23514. Rename by badge id (docs/migration-recovery.md §5.2).', v_cnt, v_maxlen);
          v_blocks := v_blocks || v_detail;
          raise warning '[PREFLIGHT BLOCK] badge_label_length -- %', v_detail;
        else
          raise notice '[PREFLIGHT PASS] badge_label_length -- all label values <= 20 chars';
        end if;
      end if;
    end if;
  end if;

  -- 8. page_token format CHECK and unique index (20261114000002).
  if to_regclass('public.token_public_badge_settings') is not null then
    select count(*) into v_cols from information_schema.columns
      where table_schema = 'public' and table_name = 'token_public_badge_settings' and column_name = 'page_token';
    if v_cols > 0 then
      v_c1 := 0;
      v_c2 := 0;
      if not exists (
        select 1 from pg_constraint
        where conrelid = 'public.token_public_badge_settings'::regclass
          and contype = 'c' and position('tu_page_' in pg_get_constraintdef(oid)) > 0
      ) then
        select count(*) into v_c1 from public.token_public_badge_settings
          where page_token is not null and page_token !~ '^tu_page_[A-Za-z0-9_-]{32}$';
        if v_c1 > 0 then
          v_detail := format('badge_page_token_format: %s non-NULL page_token values do not match ^tu_page_[A-Za-z0-9_-]{32}$ (SQLSTATE 23514). Regenerate tokens via settings reset / clear to NULL for lazy re-issue (never print tokens; docs/migration-recovery.md §5.3).', v_c1);
          v_blocks := v_blocks || v_detail;
          raise warning '[PREFLIGHT BLOCK] badge_page_token -- %', v_detail;
        end if;
      end if;
      if not exists (
        select 1 from pg_indexes
        where schemaname = 'public' and indexname = 'token_public_badge_settings_page_token_key'
      ) then
        select count(*) into v_c2 from (
          select page_token from public.token_public_badge_settings
          where page_token is not null group by page_token having count(*) > 1
        ) d;
        if v_c2 > 0 then
          v_detail := format('badge_page_token_duplicate: %s duplicate non-NULL page_token values block unique index token_public_badge_settings_page_token_key (SQLSTATE 23505). Clear duplicates to NULL so the app lazily re-issues (docs/migration-recovery.md §5.3).', v_c2);
          v_blocks := v_blocks || v_detail;
          raise warning '[PREFLIGHT BLOCK] badge_page_token -- %', v_detail;
        end if;
      end if;
      if v_c1 = 0 and v_c2 = 0 then
        raise notice '[PREFLIGHT PASS] badge_page_token -- no duplicate or malformed page_token rows';
      end if;
    end if;
  end if;

  -- 9. token_sessions account-level source ban (20261126000000, SQLSTATE 23514).
  if to_regclass('public.token_sessions') is not null then
    if exists (
      select 1 from pg_constraint
      where conrelid = 'public.token_sessions'::regclass
        and conname = 'token_sessions_account_level_source_check'
    ) then
      raise notice '[PREFLIGHT PASS] sessions_account_level_source -- account-level source CHECK already present';
    else
      select count(*),
             count(*) filter (where lower(source) = 'cursor'),
             count(*) filter (where lower(source) = 'trae-cn'),
             count(*) filter (where lower(source) = 'freebuff')
        into v_cnt, v_c1, v_c2, v_c3
        from public.token_sessions
        where lower(source) in ('cursor', 'trae-cn', 'freebuff');
      if v_cnt > 0 then
        v_detail := format('sessions_account_level_source: %s token_sessions rows use account-level sources (cursor=%s, trae-cn=%s, freebuff=%s). 20261126000000 fails with SQLSTATE 23514. These rows do not belong in device-level Sessions; reconcile/delete only offending rows with operator approval after confirming hourly buckets hold account totals (docs/migration-recovery.md §5.5).',
          v_cnt, v_c1, v_c2, v_c3);
        v_blocks := v_blocks || v_detail;
        raise warning '[PREFLIGHT BLOCK] sessions_account_level_source -- %', v_detail;
      else
        raise notice '[PREFLIGHT PASS] sessions_account_level_source -- no account-level sources in token_sessions';
      end if;
    end if;
  end if;

  -- 10. Badge label per-user uniqueness (20261202000001, SQLSTATE 23505).
  if to_regclass('public.token_public_badges') is not null then
    select count(*) into v_cols from information_schema.columns
      where table_schema = 'public' and table_name = 'token_public_badges' and column_name = 'label';
    if v_cols > 0 then
      if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'token_public_badges_user_label_unique') then
        raise notice '[PREFLIGHT PASS] badge_label_unique_per_user -- unique index already present';
      else
        select count(*), coalesce(sum(c - 1), 0) into v_cnt, v_extra from (
          select user_id, lower(btrim(label)) as norm_label, count(*) as c
          from public.token_public_badges
          where btrim(label) <> ''
          group by user_id, lower(btrim(label)) having count(*) > 1
        ) d;
        if v_cnt > 0 then
          v_detail := format('badge_label_unique_per_user: %s duplicate (user_id, lower(btrim(label))) groups among non-blank labels (%s excess rows; revoked badges included, blank labels exempt). 20261202000001 fails with SQLSTATE 23505. Rename specific badge rows by id after inspecting them (docs/migration-recovery.md §5.3).', v_cnt, v_extra);
          v_blocks := v_blocks || v_detail;
          raise warning '[PREFLIGHT BLOCK] badge_label_unique_per_user -- %', v_detail;
        else
          raise notice '[PREFLIGHT PASS] badge_label_unique_per_user -- no duplicate non-blank labels per user';
        end if;
      end if;
    end if;
  end if;

  -- 11. RLS posture warning (non-blocking; audit guard).
  v_cnt := 0;
  v_detail := '';
  for r in
    select c.relname::text as tname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'token\_%' and not c.relrowsecurity
    order by c.relname
  loop
    v_cnt := v_cnt + 1;
    v_detail := v_detail || case when v_detail = '' then '' else ',' end || r.tname;
  end loop;
  if v_cnt > 0 then
    v_warns := v_warns || format('rls_disabled: %s token_* tables lack RLS (%s). Enable with `alter table public.<table> enable row level security;` (docs/rewrite-plan.md §3).', v_cnt, v_detail);
    raise warning '[PREFLIGHT WARN] rls_disabled -- %s token_* tables without RLS: %', v_cnt, v_detail;
  else
    raise notice '[PREFLIGHT PASS] rls_posture -- all existing public.token_* tables have RLS enabled';
  end if;

  -- 12. avatars bucket config info (helps verify 20261024000002 / 20261202000000 / 20261231000000).
  if to_regclass('storage.buckets') is not null then
    begin
      select b.file_size_limit::text, coalesce(array_to_string(b.allowed_mime_types, ','), '(null)')
        into v_detail, v_ledger_max
        from storage.buckets b where b.id = 'avatars';
      if found then
        raise notice '[PREFLIGHT INFO] avatars_bucket -- file_size_limit=%, allowed_mime_types=% (info only; demo must also check avatars write policies are dropped)', v_detail, v_ledger_max;
      else
        raise notice '[PREFLIGHT INFO] avatars_bucket -- bucket avatars not present';
      end if;
    exception
      when insufficient_privilege or undefined_table or undefined_column then
        raise notice '[PREFLIGHT INFO] avatars_bucket -- skipped (not readable by current role)';
    end;
  end if;

  v_blocks_len := coalesce(array_length(v_blocks, 1), 0);
  v_warns_len := coalesce(array_length(v_warns, 1), 0);

  if v_blocks_len > 0 then
    raise exception using
      errcode = 'P0001',
      message = format(
        E'PRE-MIGRATION PREFLIGHT BLOCKED: %s check(s) failed. Fix before running migrations; runbook docs/migration-recovery.md:\n  - %s',
        v_blocks_len, array_to_string(v_blocks, E'\n  - ')
      ),
      hint = 'Run SELECT-only inspection queries from docs/migration-recovery.md §2 and apply operator-approved remediation from §5.';
  end if;

  raise notice '[PREFLIGHT PASS] ALL CHECKS PASSED (warnings=%) -- safe to proceed with incremental migrations per docs/migration-recovery.md', v_warns_len;
end
$preflight$;
