-- A writer already admitted must commit before teardown inventories the Space.
-- FOR SHARE conflicts with a lifecycle update. A serializable writer with an
-- older snapshot must retry instead of writing through a stale admission check.
CREATE FUNCTION public.check_space_content_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  previous_space text;
  target record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    previous_space := OLD."spaceId";
    IF TG_TABLE_NAME = 'computers' THEN
      -- A provisioner admitted before deletion retains responsibility for
      -- recording its handle, including a handle it failed to roll back.
      IF NEW."spaceId" = previous_space AND OLD.state = 'booting' AND NEW.state <> 'booting' THEN
        RETURN NEW;
      END IF;
      -- Retiring a provider and releasing its handle are part of teardown.
      IF NEW."spaceId" = previous_space AND NEW.state NOT IN ('booting', 'running')
         AND (NEW."providerRef" IS NULL OR NEW."providerRef" IS NOT DISTINCT FROM OLD."providerRef") THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;

  -- Lock both ends of a move in the same order. An expired deletion is still
  -- in progress until recovery completes or explicitly releases the claim.
  FOR target IN
    SELECT id, "deletingAt", "deletionClaimId" FROM public.spaces
    WHERE id IN (previous_space, NEW."spaceId")
    ORDER BY id FOR SHARE
  LOOP
    IF target."deletingAt" IS NOT NULL THEN
      IF target."deletionClaimId" LIKE 'organization-deletion:%' THEN
        RAISE EXCEPTION 'Organization deletion is in progress';
      END IF;
      RAISE EXCEPTION 'Space deletion is in progress';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

CREATE TRIGGER guard_bot_admission BEFORE INSERT OR UPDATE OF "spaceId"
  ON public.bots FOR EACH ROW EXECUTE FUNCTION public.check_space_content_admission();
CREATE TRIGGER guard_artifact_admission BEFORE INSERT OR UPDATE OF "spaceId", "storageKey"
  ON public.artifacts FOR EACH ROW EXECUTE FUNCTION public.check_space_content_admission();
CREATE TRIGGER guard_secret_admission BEFORE INSERT OR UPDATE OF "spaceId", ciphertext
  ON public.secrets FOR EACH ROW EXECUTE FUNCTION public.check_space_content_admission();
CREATE TRIGGER guard_computer_admission BEFORE INSERT OR UPDATE OF "spaceId", state, "providerRef"
  ON public.computers FOR EACH ROW EXECUTE FUNCTION public.check_space_content_admission();
