-- Partner feedback: optional 1–5 comparison rating ("compared with how you reported to CRAF'd
-- before, how was reporting in PRISM?"; 1 = much harder, 5 = much easier).
-- Nullable: existing rows and partners who skip it (e.g. first-time reporters) have no value.
ALTER TABLE reporting_platform.partner_feedback
  ADD COLUMN IF NOT EXISTS comparison_rating smallint CHECK (comparison_rating BETWEEN 1 AND 5);
