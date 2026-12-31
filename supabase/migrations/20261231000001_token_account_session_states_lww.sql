-- Keep account-level session summaries from moving backwards (or being
-- overwritten by equal-time replays) when requests complete out of order.
-- Strict snapshot_verified_at last-wins matches the CLI's local
-- upsertAccountSessionStates and token_upsert_account_session_states RPC:
-- equal timestamps keep the first-applied row, older timestamps are skipped.

create or replace function public.token_account_session_state_lww()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.snapshot_verified_at <= old.snapshot_verified_at then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists token_account_session_state_lww
  on public.token_account_session_states;

create trigger token_account_session_state_lww
  before update on public.token_account_session_states
  for each row execute function public.token_account_session_state_lww();

comment on function public.token_account_session_state_lww() is
  'Strict snapshot_verified_at LWW backstop: reject older or equal-time snapshots (only strictly newer overwrites).';

revoke all on function public.token_account_session_state_lww() from public;
grant execute on function public.token_account_session_state_lww() to service_role;
