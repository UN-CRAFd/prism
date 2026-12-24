-- Annual Reports: the budget table on Funding & Expenditure is shown to partners by default.
-- Admin switch per report; partners lose the table when false. Final Reports use show_final_budget
-- (off by default) and Project Updates ignore both.
SET search_path TO reporting_platform;

ALTER TABLE reports ADD COLUMN IF NOT EXISTS show_annual_budget BOOLEAN NOT NULL DEFAULT TRUE;
