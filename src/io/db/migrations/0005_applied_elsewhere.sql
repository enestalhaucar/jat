-- 0005_applied_elsewhere: when the owner applied to a job JAT did not send (RULES §5). Additive only.
--
-- applications.applied_elsewhere_at: the date the SITE shows next to "Applied", as the start of that
-- local day; NULL when it shows none. Not submitted_at, which the daily limits count. That a row was
-- applied to outside JAT is told by its status event (reason APPLIED_ELSEWHERE), not by this column.

ALTER TABLE applications ADD COLUMN applied_elsewhere_at TEXT CHECK (applied_elsewhere_at GLOB '????-??-??T??:??:??.???Z');
