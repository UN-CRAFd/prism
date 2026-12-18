-- Partner explicitly confirms the report has no project implementation photos to report
-- (Testimonials > "Photos from Project Implementation"). Like no_partnerships_confirmed: that
-- table counts as complete when it has complete rows OR this flag is set (zero rows without the
-- flag is NOT complete). Cleared automatically when a photo row is added.
ALTER TABLE reporting_platform.reports
  ADD COLUMN IF NOT EXISTS no_ground_photos_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
