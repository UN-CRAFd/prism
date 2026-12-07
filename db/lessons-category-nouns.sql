-- Lessons-learned categories: use nouns throughout (the dropdown mixed nouns and
-- adjectives). Renames the stored values to match lib/options.json:
--   Financial      → Finance
--   Organizational → Organisation
--   Operational    → Operations
--
-- lessons_learned.category is a comma-joined TEXT list (multiselect, see
-- section-table-editor.tsx), so each value is replaced as a whole word inside
-- the list (\m … \M are PostgreSQL word boundaries).
--
-- Run the SELECTs first to see what will change, then the transaction.

-- 1. Rows that will change
SELECT id, report_id, category
  FROM reporting_platform.lessons_learned
 WHERE category ~ '\m(Financial|Organizational|Operational)\M'
 ORDER BY id;

-- 2. Admin overrides of the dropdown (annual / final / update). If any of these
--    contain a "lessonsCategory" group, its items override options.json and must
--    be renamed in Admin › Report forms as well (only the key is listed, never the
--    value of other settings).
SELECT key
  FROM reporting_platform.app_settings
 WHERE key LIKE 'option_overrides%'
   AND value::text LIKE '%lessonsCategory%';

-- 3. Rename
BEGIN;

UPDATE reporting_platform.lessons_learned
   SET category = regexp_replace(
                    regexp_replace(
                      regexp_replace(category, '\mFinancial\M', 'Finance', 'g'),
                    '\mOrganizational\M', 'Organisation', 'g'),
                  '\mOperational\M', 'Operations', 'g')
 WHERE category ~ '\m(Financial|Organizational|Operational)\M';

-- Should return no rows:
SELECT id, category
  FROM reporting_platform.lessons_learned
 WHERE category ~ '\m(Financial|Organizational|Operational)\M';

COMMIT;
