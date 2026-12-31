-- Demo resets rewrite whole tables without guaranteeing newer row timestamps.
-- This singleton generation is the explicit fence for every server-side read
-- cache and the dashboard data-version signal. The seed bumps it only after all
-- deletes and inserts complete. Idempotent.

create table if not exists public.token_dataset_generation (
  singleton boolean primary key default true check (singleton),
  generation bigint not null default 1 check (generation >= 1),
  updated_at timestamptz not null default clock_timestamp()
);

insert into public.token_dataset_generation (singleton, generation)
values (true, 1)
on conflict (singleton) do nothing;

alter table public.token_dataset_generation enable row level security;
revoke all on public.token_dataset_generation from public, anon, authenticated;
grant all on public.token_dataset_generation to service_role;

create or replace function public.bump_token_dataset_generation()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_generation bigint;
begin
  update public.token_dataset_generation
  set generation = generation + 1,
      updated_at = clock_timestamp()
  where singleton = true
  returning generation into next_generation;

  if next_generation is null then
    raise exception 'token_dataset_generation singleton row is missing';
  end if;

  return next_generation;
end;
$$;

revoke all on function public.bump_token_dataset_generation() from public, anon, authenticated;
grant execute on function public.bump_token_dataset_generation() to service_role;
