-- Partner feedback
--
-- Feedback partners send about PRISM itself. The form has three optional
-- questions (what was easy, what was hard, suggestions) and an optional name;
-- at least one of the three answers must be filled in. Partners share one login
-- per organisation, so `submitter_name` is how a person can say who they are.
--
-- `report_id` is NULL for general feedback that is not about a specific
-- document; when the form is opened from a document it points at that report,
-- and the link is dropped (SET NULL) if the report is deleted. `page_path` is
-- the page the partner was on when they opened the form.
--
-- `seen_at` drives the admin Home alert: NULL means no admin has seen the
-- feedback yet.

CREATE TABLE IF NOT EXISTS reporting_platform.partner_feedback (
    id             SERIAL       PRIMARY KEY,
    partner_id     INTEGER      NOT NULL REFERENCES reporting_platform.partners(id) ON DELETE CASCADE,
    report_id      INTEGER      REFERENCES reporting_platform.reports(id) ON DELETE SET NULL,
    submitter_name TEXT,
    what_was_easy  TEXT,
    what_was_hard  TEXT,
    suggestions    TEXT,
    page_path      TEXT,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    seen_at        TIMESTAMPTZ,
    -- At least one answer must have content; the name does not count.
    CONSTRAINT partner_feedback_has_answer CHECK (
        COALESCE(btrim(what_was_easy), '') <> ''
        OR COALESCE(btrim(what_was_hard), '') <> ''
        OR COALESCE(btrim(suggestions), '') <> ''
    )
);

GRANT SELECT, INSERT, UPDATE, DELETE ON reporting_platform.partner_feedback TO prism_app;
GRANT USAGE, SELECT ON SEQUENCE reporting_platform.partner_feedback_id_seq TO prism_app;
