-- 0004_submit_safety: two columns that keep a submit safe (RULES §6.1, §8). Additive only.
--
-- status_events.submit_rejected: this event left `applying` because the site visibly refused the
-- form (a validation error), so nothing was sent. Without it an exit from `applying` other than
-- `applied` is an uncertain submit, which only the owner or a mail settles.
-- applications.cv_pdf_hash: sha256 of the cv.pdf that `app applying` accepted.

ALTER TABLE status_events ADD COLUMN submit_rejected INTEGER NOT NULL DEFAULT 0 CHECK (submit_rejected IN (0, 1));
ALTER TABLE applications ADD COLUMN cv_pdf_hash TEXT;
