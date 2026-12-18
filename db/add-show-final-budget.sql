-- Final Reports: the budget table on Funding & Expenditure is hidden from partners by default.
-- Admin switch per report; partners see the table only when true. Annual Reports and Project Updates ignore it.
SET search_path TO reporting_platform;

ALTER TABLE reports ADD COLUMN IF NOT EXISTS show_final_budget BOOLEAN NOT NULL DEFAULT FALSE;
