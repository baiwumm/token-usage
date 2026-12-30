-- Account-level session snapshots use the same strict freshness rule as the
-- CLI's local canonical map: only a strictly newer snapshot_verified_at may
-- replace the stored row. Equal-time replays keep the first-applied row.
--
-- RLS posture matches the other token_* tables: enabled with zero policies;
-- only service_role may execute the writer. Safe to replay.

create or replace function public.token_upsert_account_session_states(
  p_user_id uuid,
  p_states jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_total integer;
  v_upserted integer;
begin
  if p_states is null or jsonb_typeof(p_states) <> 'array' then
    return jsonb_build_object('upserted', 0, 'skipped', 0);
  end if;

  v_total := jsonb_array_length(p_states);

  with incoming as (
    select
      p_user_id as user_id,
      entry->>'source' as source,
      entry->>'session_id' as session_id,
      entry->>'model' as model,
      (entry->>'bucket_start')::timestamptz as bucket_start,
      (entry->>'snapshot_verified_at')::timestamptz as snapshot_verified_at,
      (entry->>'input_tokens')::bigint as input_tokens,
      (entry->>'cached_input_tokens')::bigint as cached_input_tokens,
      (entry->>'cache_creation_input_tokens')::bigint as cache_creation_input_tokens,
      (entry->>'output_tokens')::bigint as output_tokens,
      (entry->>'reasoning_output_tokens')::bigint as reasoning_output_tokens,
      (entry->>'total_tokens')::bigint as total_tokens
    from jsonb_array_elements(p_states) with ordinality as rows(entry, position)
  ),
  deduped as (
    select distinct on (source, session_id) *
    from incoming
    order by source, session_id, snapshot_verified_at desc, position asc
  ),
  upserted as (
    insert into public.token_account_session_states (
      user_id,
      source,
      session_id,
      model,
      bucket_start,
      snapshot_verified_at,
      input_tokens,
      cached_input_tokens,
      cache_creation_input_tokens,
      output_tokens,
      reasoning_output_tokens,
      total_tokens
    )
    select
      user_id,
      source,
      session_id,
      model,
      bucket_start,
      snapshot_verified_at,
      input_tokens,
      cached_input_tokens,
      cache_creation_input_tokens,
      output_tokens,
      reasoning_output_tokens,
      total_tokens
    from deduped
    on conflict (user_id, source, session_id)
    do update set
      model = excluded.model,
      bucket_start = excluded.bucket_start,
      snapshot_verified_at = excluded.snapshot_verified_at,
      input_tokens = excluded.input_tokens,
      cached_input_tokens = excluded.cached_input_tokens,
      cache_creation_input_tokens = excluded.cache_creation_input_tokens,
      output_tokens = excluded.output_tokens,
      reasoning_output_tokens = excluded.reasoning_output_tokens,
      total_tokens = excluded.total_tokens,
      updated_at = clock_timestamp()
    where excluded.snapshot_verified_at
      > public.token_account_session_states.snapshot_verified_at
    returning 1
  )
  select count(*) into v_upserted from upserted;

  return jsonb_build_object(
    'upserted', v_upserted,
    'skipped', v_total - v_upserted
  );
end;
$$;

revoke all on function public.token_upsert_account_session_states(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.token_upsert_account_session_states(uuid, jsonb)
  to service_role;

comment on function public.token_upsert_account_session_states(uuid, jsonb) is
  'Strict snapshot_verified_at last-wins for account-level session states; equal-time replays are no-ops.';
