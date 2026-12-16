BEGIN;
-- Group membership used to inherit owner-only writes from the group's visibility.
-- Preserve that boundary when allowing invited members to read the roster.
ALTER POLICY chat_group_members_tenant ON chat_group_members USING (
  EXISTS (SELECT 1 FROM chat_groups g WHERE g.id = chat_group_members."groupId"
    AND g."userId" = NULLIF(current_setting('app.user_id', true), ''))
  AND EXISTS (SELECT 1 FROM bots b WHERE b.id = chat_group_members."botId")
);

CREATE POLICY chat_groups_shared_read ON chat_groups FOR SELECT USING (
  "spaceId" = NULLIF(current_setting('app.space_id', true), '')
  AND EXISTS (
    SELECT 1 FROM space_members m
    JOIN spaces s ON s.id = m."spaceId" AND s."organizationId" = m."organizationId"
    WHERE m."spaceId" = chat_groups."spaceId"
      AND m."userId" = NULLIF(current_setting('app.user_id', true), '')
      AND s."deletingAt" IS NULL
  )
);

CREATE POLICY chat_group_members_shared_read ON chat_group_members FOR SELECT USING (
  EXISTS (SELECT 1 FROM chat_groups g JOIN bots b ON b."spaceId" = g."spaceId"
    WHERE g.id = chat_group_members."groupId" AND b.id = chat_group_members."botId")
);

-- Sending a group message takes a row lock and advances updatedAt. A member
-- cannot use that permission to edit the group or take over its ownership.
CREATE FUNCTION guard_shared_group_activity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."userId" IS DISTINCT FROM NULLIF(current_setting('app.user_id', true), '')
     AND app_rls_bypass() IS NOT TRUE
     AND (to_jsonb(NEW) - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'updatedAt') THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_shared_group_activity BEFORE UPDATE ON chat_groups
  FOR EACH ROW WHEN (current_setting('app.user_id', true) <> '')
  EXECUTE FUNCTION guard_shared_group_activity();

CREATE POLICY chat_groups_shared_activity ON chat_groups FOR UPDATE USING (
  "spaceId" = NULLIF(current_setting('app.space_id', true), '')
  AND EXISTS (
    SELECT 1 FROM space_members m
    JOIN spaces s ON s.id = m."spaceId" AND s."organizationId" = m."organizationId"
    WHERE m."spaceId" = chat_groups."spaceId"
      AND m."userId" = NULLIF(current_setting('app.user_id', true), '')
      AND s."deletingAt" IS NULL
  )
);
COMMIT;
