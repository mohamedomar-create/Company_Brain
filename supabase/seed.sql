-- Local/staging only. Synthetic data; never run against production.
-- Users are created through invitations (see tests/db/helpers.ts for the automated version).
insert into public.workspaces (name, settings) values
  ('TotalCare Demo', '{"ai_monthly_cap_egp": 300}'),
  ('Isolation Test Co', '{"ai_monthly_cap_egp": 50}');
