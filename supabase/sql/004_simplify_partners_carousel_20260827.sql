-- Applied in production on 2026-08-27.
-- Simplifies Parceiros Jungle into image slides with an optional caption.

BEGIN;

ALTER TABLE public.partners
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS caption text NOT NULL DEFAULT '';

ALTER TABLE public.partners
  ALTER COLUMN name DROP NOT NULL,
  ALTER COLUMN slug DROP NOT NULL,
  ALTER COLUMN category DROP NOT NULL;

ALTER TABLE public.partners
  DROP CONSTRAINT IF EXISTS partners_name_check,
  DROP CONSTRAINT IF EXISTS partners_category_check,
  DROP CONSTRAINT IF EXISTS partners_slug_check;

-- Preserve any slide created before the simplified UI was released.
UPDATE public.partners
SET
  image_url = COALESCE(image_url, cover_url, logo_url),
  caption = CASE
    WHEN caption = '' THEN COALESCE(NULLIF(description, ''), '')
    ELSE caption
  END
WHERE image_url IS NULL
  AND COALESCE(cover_url, logo_url) IS NOT NULL;

COMMIT;
