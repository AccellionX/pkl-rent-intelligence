-- Separate internal review notes from owner-facing comparable commentary.
-- Additive only: historical snapshots and existing notes rows are preserved.
-- New PDF/DOCX assembly uses owner_facing_notes exclusively; notes stay staff-only.

ALTER TABLE public.comparable_unit_data
  ADD COLUMN IF NOT EXISTS owner_facing_notes text;

COMMENT ON COLUMN public.comparable_unit_data.notes IS
  'Internal staff/review audit notes. Never auto-printed in owner-facing PDF/DOCX.';

COMMENT ON COLUMN public.comparable_unit_data.owner_facing_notes IS
  'Explicitly designated owner-facing comparable commentary for PDF/DOCX when set.';
