ALTER TABLE "public"."devices"
  ADD COLUMN IF NOT EXISTS "google_place_id" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "formatted_address" TEXT,
  ADD COLUMN IF NOT EXISTS "lat" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "lng" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "google_maps_uri" TEXT,
  ADD COLUMN IF NOT EXISTS "place_rating" NUMERIC(2,1),
  ADD COLUMN IF NOT EXISTS "place_user_ratings_total" INTEGER,
  ADD COLUMN IF NOT EXISTS "place_photo_names" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "place_opening_hours" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "place_synced_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "devices_google_place_id_idx" ON "public"."devices" ("google_place_id");
