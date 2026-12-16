BEGIN;

-- Sections organize ordinary shared chats. Keep the creator on inserts and
-- allow members to organize the same sections only in the active Space.
DROP POLICY bot_sections_tenant ON bot_sections;
DO $$
DECLARE
  member_condition text := $member$
    "spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND EXISTS (
      SELECT 1 FROM space_members m
      JOIN spaces s ON s.id = m."spaceId" AND s."organizationId" = m."organizationId"
      WHERE m."spaceId" = bot_sections."spaceId"
        AND m."userId" = NULLIF(current_setting('app.user_id', true), '')
        AND s."deletingAt" IS NULL
    )
  $member$;
BEGIN
  EXECUTE format('CREATE POLICY bot_sections_tenant ON bot_sections FOR SELECT USING (%s)', member_condition);
  EXECUTE format('CREATE POLICY bot_sections_remove ON bot_sections FOR DELETE USING (%s)', member_condition);
  EXECUTE format('CREATE POLICY bot_sections_edit ON bot_sections FOR UPDATE USING (%s)', member_condition);
  EXECUTE format($insert$CREATE POLICY bot_sections_create ON bot_sections FOR INSERT WITH CHECK (
    "userId" = NULLIF(current_setting('app.user_id', true), '') AND (%s)
  )$insert$, member_condition);
END $$;

CREATE FUNCTION guard_section_identity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app_rls_bypass() IS NOT TRUE AND
     (NEW.id, NEW."userId", NEW."spaceId") IS DISTINCT FROM
     (OLD.id, OLD."userId", OLD."spaceId") THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_section_identity BEFORE UPDATE OF id, "spaceId", "userId" ON bot_sections
  FOR EACH ROW EXECUTE FUNCTION guard_section_identity();

COMMIT;
