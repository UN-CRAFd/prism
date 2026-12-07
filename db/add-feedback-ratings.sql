-- Partner feedback: two 1–5 ratings (ease of use required in the form, satisfaction optional).
-- Both columns are nullable: existing rows have no rating.
ALTER TABLE reporting_platform.partner_feedback
  ADD COLUMN IF NOT EXISTS ease_rating smallint CHECK (ease_rating BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS satisfaction_rating smallint CHECK (satisfaction_rating BETWEEN 1 AND 5);

-- The three text answers are all optional now, so the "at least one answer" rule
-- from add-partner-feedback.sql no longer applies.
ALTER TABLE reporting_platform.partner_feedback
  DROP CONSTRAINT IF EXISTS partner_feedback_has_answer;
