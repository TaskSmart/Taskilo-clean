-- Use the existing transaction context and the same keyed bypass as the parent
-- tables. A missing context must grant no tenant access, including on writes.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'action_auto_review_preferences', 'space_model_preferences', 'space_voice_preferences',
    'bot_sections', 'chat_groups', 'notification_preferences', 'space_memory_configs',
    'local_agent_devices', 'messaging_link_codes'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING ((SELECT app_rls_bypass()))', t || '_system', t);
    EXECUTE format($policy$CREATE POLICY %I ON %I USING (
      "spaceId" = NULLIF(current_setting('app.space_id', true), '') AND
      "userId" = NULLIF(current_setting('app.user_id', true), '')
    )$policy$, t || '_tenant', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY[
    'bot_deletions', 'cloud_agents', 'external_effects', 'agent_homes', 'browser_profiles'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING ((SELECT app_rls_bypass()))', t || '_system', t);
    EXECUTE format($policy$CREATE POLICY %I ON %I USING (
      "spaceId" = NULLIF(current_setting('app.space_id', true), '')
    )$policy$, t || '_tenant', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY[
    'space_keys', 'plugin_submissions', 'user_devices', 'user_device_connections', 'chat_group_members',
    'attempts', 'computer_updates', 'computer_execution_leases', 'messaging_channels',
    'messaging_channel_members', 'agent_connections', 'local_agent_folder_grants',
    'local_agent_sessions', 'local_agent_runs', 'local_agent_run_events'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING ((SELECT app_rls_bypass()))', t || '_system', t);
  END LOOP;
END $$;

-- The dedicated key store writes wrapped keys. Vault reads also look up the
-- latest version under the account and Space namespaces before encrypting.
CREATE POLICY space_keys_tenant ON space_keys FOR SELECT USING (
  "spaceId" IN (
    NULLIF(current_setting('app.space_id', true), ''),
    'vault:' || NULLIF(current_setting('app.space_id', true), ''),
    'user:' || NULLIF(current_setting('app.user_id', true), '')
  )
);

-- Submissions are handled only by system operations. Child policies follow
-- their protected parents so that future access restrictions also apply here.
CREATE POLICY user_devices_tenant ON user_devices
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY user_device_connections_tenant ON user_device_connections
  USING (EXISTS (SELECT 1 FROM user_devices d WHERE d.id = "user_device_connections"."deviceId"));
CREATE POLICY chat_group_members_tenant ON chat_group_members
  USING (EXISTS (SELECT 1 FROM chat_groups g WHERE g.id = chat_group_members."groupId")
     AND EXISTS (SELECT 1 FROM bots b WHERE b.id = chat_group_members."botId"));
CREATE POLICY attempts_tenant ON attempts
  USING (EXISTS (SELECT 1 FROM runs r WHERE r.id = attempts."runId"));
CREATE POLICY computer_updates_tenant ON computer_updates
  USING (EXISTS (SELECT 1 FROM computers c WHERE c.id = computer_updates."computerId"));
CREATE POLICY computer_execution_leases_tenant ON computer_execution_leases
  USING (EXISTS (SELECT 1 FROM computers c WHERE c.id = computer_execution_leases."computerId"));
CREATE POLICY messaging_channels_tenant ON messaging_channels
  USING (EXISTS (SELECT 1 FROM threads t WHERE t.id = messaging_channels."threadId"));
CREATE POLICY messaging_channel_members_tenant ON messaging_channel_members
  USING (EXISTS (SELECT 1 FROM messaging_channels c WHERE c.id = messaging_channel_members."channelId"));
CREATE POLICY agent_connections_tenant ON agent_connections
  USING (EXISTS (SELECT 1 FROM bots b WHERE b.id = agent_connections."requesterBotId")
     AND EXISTS (SELECT 1 FROM bots b WHERE b.id = agent_connections."targetBotId"));
CREATE POLICY local_agent_folder_grants_tenant ON local_agent_folder_grants
  USING (EXISTS (SELECT 1 FROM local_agent_devices d WHERE d.id = local_agent_folder_grants."deviceId"));
CREATE POLICY local_agent_sessions_tenant ON local_agent_sessions
  USING (EXISTS (SELECT 1 FROM local_agent_devices d WHERE d.id = local_agent_sessions."deviceId")
     AND EXISTS (SELECT 1 FROM threads t WHERE t.id = local_agent_sessions."threadId"));
CREATE POLICY local_agent_runs_tenant ON local_agent_runs
  USING (EXISTS (SELECT 1 FROM local_agent_devices d WHERE d.id = local_agent_runs."deviceId")
     AND EXISTS (SELECT 1 FROM runs r WHERE r.id = local_agent_runs."runId"));
CREATE POLICY local_agent_run_events_tenant ON local_agent_run_events
  USING (EXISTS (SELECT 1 FROM local_agent_runs r WHERE r."runId" = local_agent_run_events."runId"));
