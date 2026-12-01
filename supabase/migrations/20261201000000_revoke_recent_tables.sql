-- T2.3 (audit 2026-12-01): bring the three newest token_* tables up to the
-- privilege baseline every earlier table already applies (enable RLS +
-- revoke all from public/anon/authenticated + grant all to service_role).
-- token_public_badge_settings / token_public_badges (20261113000001) and
-- token_pricing_overrides (20261122000000) enabled RLS with zero policies but
-- skipped the REVOKE/GRANT pair, so those roles kept their SQL-level table
-- grants and service_role relied on implicit ownership. Idempotent.

alter table public.token_public_badge_settings enable row level security;
revoke all on public.token_public_badge_settings from public, anon, authenticated;
grant all on public.token_public_badge_settings to service_role;

alter table public.token_public_badges enable row level security;
revoke all on public.token_public_badges from public, anon, authenticated;
grant all on public.token_public_badges to service_role;

alter table public.token_pricing_overrides enable row level security;
revoke all on public.token_pricing_overrides from public, anon, authenticated;
grant all on public.token_pricing_overrides to service_role;
