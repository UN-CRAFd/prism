ALTER TABLE reporting_platform.surveys DROP CONSTRAINT IF EXISTS surveys_assessment_check;
ALTER TABLE reporting_platform.surveys ADD CONSTRAINT surveys_assessment_check CHECK (assessment BETWEEN 0 AND 5);
