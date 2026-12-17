-- Risk Owner: one organization per risk.
-- Stores the id of a participating row in project_organizations (the same rows the Tranche release
-- schedule uses). NULL = the project's lead organization (the effective default), so existing risks
-- need no backfill. No foreign key on purpose: if an organization is later removed from General
-- Information the risk shows "owner not listed" and must be re-assigned, instead of silently
-- turning into a lead-owned risk.
-- A risk carried over into a report/update reads its owner live from its origin risk
-- (origin_risk_id), so nothing is copied when a report is created.
SET search_path TO reporting_platform;

ALTER TABLE risk_management ADD COLUMN IF NOT EXISTS risk_owner_org INTEGER;
