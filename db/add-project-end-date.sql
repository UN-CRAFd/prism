-- Projects: explicit end date (nullable). When set, it is the project's end date
-- and project_duration_months is derived from it (rounded up) by the API.
-- When NULL, the end date stays start + project_duration_months (existing behaviour).
-- Table-level grants cover new columns: no GRANT needed.
ALTER TABLE reporting_platform.projects ADD COLUMN IF NOT EXISTS end_date DATE;
