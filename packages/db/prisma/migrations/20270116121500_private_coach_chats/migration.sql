BEGIN;

-- A Space can become shared long after Coach has answered private questions.
-- Use the original template owner even when a bot has been renamed or archived.
-- Messages and memory revisions already inherit their parent row's visibility.
DO $$
DECLARE
  relation_name text;
  bot_column text;
  tenant_filter text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'bots', 'threads', 'events', 'tasks', 'runs', 'routines', 'memory_documents', 'artifacts'
  ] LOOP
    bot_column := CASE WHEN relation_name = 'bots' THEN 'id' ELSE 'botId' END;
    -- Preserve each existing tenant predicate and leave the keyed system policy alone.
    SELECT qual INTO STRICT tenant_filter FROM pg_policies
      WHERE schemaname = 'public' AND tablename = relation_name
        AND policyname = relation_name || '_tenant' AND qual IS NOT NULL AND with_check IS NULL;
    EXECUTE format($policy$
      ALTER POLICY %3$I ON %1$I USING ((%4$s) AND (
        %1$I.%2$I IS NULL
        OR %1$I.%2$I NOT IN (
          SELECT ai."botId" FROM agent_imports ai
          WHERE ai.source = 'template' AND ai."importKey" = 'template:coach'
            AND ai."userId" IS DISTINCT FROM NULLIF(current_setting('app.user_id', true), '')
        )
      ))
    $policy$, relation_name, bot_column, relation_name || '_tenant', tenant_filter);
  END LOOP;
END $$;

COMMIT;
