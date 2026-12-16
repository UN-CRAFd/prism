-- Work Plan descriptions: one optional description per Output and per Activity, written in
-- the ProDoc Work Plan and shown read-only in reports and project updates.
--
-- The work plan is one table of activity rows (workplan_activities); an Output is the group of
-- rows that share objective_num / objective_text, so its description is stored on every row of
-- the group (like the output's text), kept identical by the editor.
--   description            – the Activity's description
--   objective_description  – the Output's description (same value on each row of the output)
-- Outcomes have no description.
--
-- reports.show_workplan_descriptions is the per-report admin switch "Show Work Plan descriptions
-- to partner" (default on). Until this has run the app keeps working without descriptions
-- (schema-drift guards in lib/workplan-descriptions.ts).

SET search_path TO reporting_platform;

ALTER TABLE workplan_activities ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE workplan_activities ADD COLUMN IF NOT EXISTS objective_description TEXT;

ALTER TABLE reports ADD COLUMN IF NOT EXISTS show_workplan_descriptions BOOLEAN NOT NULL DEFAULT true;
