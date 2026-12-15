-- Recording reference on PBX call detail records.
-- Forward-only. Apply after 014_pbx_cdr.sql.

ALTER TABLE pbx_cdr ADD COLUMN IF NOT EXISTS recording_path text;
