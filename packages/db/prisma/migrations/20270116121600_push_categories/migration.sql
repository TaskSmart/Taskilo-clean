ALTER TABLE "push_registrations" ADD COLUMN "mutedCategories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
