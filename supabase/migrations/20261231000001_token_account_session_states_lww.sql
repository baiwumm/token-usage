-- Keep account-level session summaries from moving backwards when requests
-- complete out of order. Equal timestamps remain last-wins to preserve the
-- ingest contract and make retries deterministic.

create or replace function public.token_account_session_state_lww()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.snapshot_verified_at < old.snapshot_verified_at then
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
  'Reject strictly older account session state snapshots; equal timestamps remain last-wins.';

revoke all on function public.token_account_session_state_lww() from public;
grant execute on function public.token_account_session_state_lww() to service_role;
