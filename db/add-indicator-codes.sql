-- Standard indicators get a fixed code IN-<n>, stored as code_number.
-- Assigned once from a dedicated sequence; never changed or reused.
-- Existing standard indicators are numbered in library order:
-- category A-Z, then name. Custom indicators stay NULL.
ALTER TABLE reporting_platform.indicators
  ADD COLUMN IF NOT EXISTS code_number INT UNIQUE;

CREATE SEQUENCE IF NOT EXISTS reporting_platform.indicator_code_seq;
GRANT USAGE, SELECT ON SEQUENCE reporting_platform.indicator_code_seq TO prism_app;

WITH ordered AS (
  SELECT id,
         ROW_NUMBER() OVER (ORDER BY lower(category) NULLS LAST, lower(name), id)
           + COALESCE((SELECT MAX(code_number) FROM reporting_platform.indicators), 0) AS n
  FROM reporting_platform.indicators
  WHERE is_standard AND code_number IS NULL
)
UPDATE reporting_platform.indicators i
SET code_number = o.n
FROM ordered o
WHERE i.id = o.id;

SELECT setval('reporting_platform.indicator_code_seq',
  COALESCE((SELECT MAX(code_number) FROM reporting_platform.indicators), 0) + 1, false);
