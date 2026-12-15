-- Version log: store the email of the admin who changed a status, next to actor_name.
-- The status-change dialog now picks the person from a list (name + email). Until this
-- has run, lib/version-log.ts writes rows without the email (schema-drift guard), so the
-- app keeps working either way. The prism_app role's table-level INSERT/SELECT grant
-- covers the new column; no extra grant is needed.

SET search_path TO reporting_platform;

ALTER TABLE version_log ADD COLUMN IF NOT EXISTS actor_email TEXT;
