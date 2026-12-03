-- Keep the version log when a project is deleted.
-- Until now version_log.project_id was NOT NULL ... ON DELETE CASCADE, so deleting a project
-- deleted its whole history. This migration:
--   1. adds project_title / partner_name so a row can still say what it was about,
--   2. backfills them for existing rows,
--   3. drops the existing project_id foreign key (found by lookup, name not assumed),
--   4. allows project_id to be NULL,
--   5. re-adds the foreign key with ON DELETE SET NULL.
-- Run once as the table owner (not prism_app, which only has INSERT/SELECT on version_log).
-- The ON DELETE SET NULL update itself is performed by the foreign-key trigger with the
-- table owner's rights, so prism_app does not need UPDATE on version_log.


-- 1. Snapshot columns (nullable; filled for every new row by logStatusChange).
ALTER TABLE reporting_platform.version_log ADD COLUMN IF NOT EXISTS project_title TEXT;
ALTER TABLE reporting_platform.version_log ADD COLUMN IF NOT EXISTS partner_name  TEXT;

-- 2. Backfill existing rows from the current projects / partners.
UPDATE reporting_platform.version_log vl
   SET project_title = p.project_title,
       partner_name  = COALESCE(pt.long_name, pt.short_name)
  FROM reporting_platform.projects p
  LEFT JOIN reporting_platform.partners pt ON pt.id = p.partner_id
 WHERE p.id = vl.project_id
   AND vl.project_title IS NULL;

-- 3. Drop the existing foreign key version_log.project_id -> projects (whatever it is called).
DO $$
DECLARE
  fk_name text;
BEGIN
  FOR fk_name IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
     WHERE c.contype = 'f'
       AND c.conrelid  = 'reporting_platform.version_log'::regclass
       AND c.confrelid = 'reporting_platform.projects'::regclass
       AND a.attname   = 'project_id'
  LOOP
    EXECUTE format('ALTER TABLE reporting_platform.version_log DROP CONSTRAINT %I', fk_name);
  END LOOP;
END $$;

-- 4. A log row may outlive its project.
ALTER TABLE reporting_platform.version_log ALTER COLUMN project_id DROP NOT NULL;

-- 5. Re-add the foreign key: deleting a project now only clears project_id on its log rows.
ALTER TABLE reporting_platform.version_log
  ADD CONSTRAINT version_log_project_id_fkey
  FOREIGN KEY (project_id) REFERENCES reporting_platform.projects(id) ON DELETE SET NULL;


-- VERIFY: the foreign key should end with "ON DELETE SET NULL"; rows_without_title should be 0
-- (rows whose project was already deleted before this migration cannot be backfilled).
SELECT c.conname,
       pg_get_constraintdef(c.oid) AS definition,
       (SELECT COUNT(*) FROM reporting_platform.version_log WHERE project_title IS NULL) AS rows_without_title
  FROM pg_constraint c
 WHERE c.contype = 'f'
   AND c.conrelid  = 'reporting_platform.version_log'::regclass
   AND c.confrelid = 'reporting_platform.projects'::regclass;
