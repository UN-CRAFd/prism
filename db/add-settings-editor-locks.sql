-- Settings editor lock: one row per admin settings area, same design as report_editor_locks
-- (see add-report-editor-lock.sql). scope as PRIMARY KEY enforces one lock per area
-- (settings, indicators, survey-questions, narrative-questions, hact-recommendations, guide;
-- the allow-list lives in /api/settings-lock). last_seen_at is kept current by the heartbeat.

SET search_path TO reporting_platform;

CREATE TABLE IF NOT EXISTS settings_editor_locks (
    scope         TEXT         PRIMARY KEY,
    session_id    TEXT         NOT NULL,
    holder_name   TEXT         NOT NULL,
    holder_role   TEXT         NOT NULL,
    acquired_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE settings_editor_locks TO prism_app;
