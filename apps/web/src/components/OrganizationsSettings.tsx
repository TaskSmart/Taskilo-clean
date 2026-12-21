import { Trans, useLingui } from "@lingui/react/macro";
import type { OrganizationList } from "@rakazo/contracts";
import { organizationLandingSpaceId } from "@rakazo/core";
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@rakazo/ui-web";
import { useEffect, useId, useRef, useState } from "react";
import { useSave } from "../lib/query/query";
import { rpc, selectedSpaceId, selectSpace } from "../lib/query/rpc";
import { errorText } from "../lib/query/user-error";

import { DeleteItemDialog } from "../pages/shell/dialogs";

const STORAGE_KEY = "taskilo:organization-spaces";
function savedSpaces(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter(([, id]) => typeof id === "string"))
      : {};
  } catch {
    return {};
  }
}

export function OrganizationsSettings({ compact = false }: { compact?: boolean }) {
  const { t } = useLingui();
  const nameInputId = useId();
  const [data, setData] = useState<OrganizationList | null>(null);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<OrganizationList["organizations"][number] | null>(null);
  const [removalTarget, setRemovalTarget] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const activeSpace = useRef(selectedSpaceId());

  const current = () => mounted.current && selectedSpaceId() === activeSpace.current;
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void rpc.organizations
      .list(undefined, { signal: controller.signal, context: { spaceId: activeSpace.current } })
      .then((next) => {
        if (current() && !controller.signal.aborted) setData(next);
      })
      .catch(() => {
        if (current() && !controller.signal.aborted) setError(t`Something went wrong. Try again.`);
      });
    return () => {
      mounted.current = false;
      controller.abort();
    };
  }, []);

  const { pending, run: commit } = useSave({
    save: async (action: "save" | "remove", client) => {
      const options = { context: { spaceId: activeSpace.current } };
      setError(null);
      if (action === "remove") {
        if (!deleting) return;
        const result = await client.organizations.remove({ organizationId: deleting.id }, options);
        return { item: deleting, result };
      }
      if (renaming) await client.organizations.rename({ organizationId: renaming, name }, options);
      else await client.organizations.create({ name }, options);
    },
    onFailed: (reason) => {
      if (current()) setError(errorText(reason, t`Something went wrong. Try again.`));
    },
    onSaved: async (removal) => {
      if (!current()) return;
      setName("");
      setRenaming(null);
      if (removal) {
        const { item, result } = removal;
        setDeleting(null);
        const saved = savedSpaces();
        delete saved[item.id];
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
        } catch {
          /* Optional history. */
        }
        if (item.id === data?.activeOrganizationId) {
          setRemovalTarget(result.activeSpaceId);
          setData(null);
          try {
            finishRemovalNavigation(result.activeSpaceId);
          } catch (reason) {
            setError(errorText(reason, t`Something went wrong. Try again.`));
          }
          return;
        }
        setData(
          (previous) =>
            previous && {
              ...previous,
              organizations: previous.organizations.filter((org) => org.id !== item.id),
            },
        );
      }
      try {
        const next = await rpc.organizations.list(undefined, {
          context: { spaceId: activeSpace.current },
        });
        if (current()) setData(next);
      } catch (reason) {
        if (current()) setError(errorText(reason, t`Something went wrong. Try again.`));
      }
    },
  });
  function save() {
    if (current() && name.trim()) commit("save");
  }
  function finishRemovalNavigation(spaceId: string) {
    if (!current()) return;
    if (!selectSpace(spaceId)) throw new Error(t`Something went wrong. Try again.`);
    activeSpace.current = spaceId;
    window.location.assign("/app");
  }
  function remove() {
    if (current() && deleting) commit("remove");
  }
  function switchTo(id: string | null) {
    const target = data?.organizations.find((item) => item.id === id);
    if (!target || pending || !current() || target.id === data?.activeOrganizationId) return;
    const saved = savedSpaces();
    if (activeSpace.current && data) saved[data.activeOrganizationId] = activeSpace.current;
    const spaceId = organizationLandingSpaceId(target, saved);
    if (!selectSpace(spaceId)) {
      setError(t`Something went wrong. Try again.`);
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      /* Last-used history is optional. */
    }
    window.location.assign("/app");
  }
  if (compact && (!data || data.organizations.length < 2)) return null;
  return (
    <section
      className="space-y-3 rounded-xl border border-border p-4"
      aria-label={t`Organizations`}
    >
      {!compact ? (
        <h3 className="text-body-lg font-medium">
          <Trans>Organizations</Trans>
        </h3>
      ) : null}
      {removalTarget ? (
        <Button
          disabled={pending}
          onClick={() => {
            try {
              finishRemovalNavigation(removalTarget);
            } catch (reason) {
              if (current()) setError(errorText(reason, t`Something went wrong. Try again.`));
            }
          }}
        >
          <Trans>Continue</Trans>
        </Button>
      ) : null}
      {data ? (
        <Select
          value={data.activeOrganizationId}
          items={data.organizations.map(({ id, name }) => ({ value: id, label: name }))}
          onValueChange={switchTo}
          disabled={pending}
        >
          <SelectTrigger aria-label={t`Switch organization`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {data.organizations.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {!compact && data ? (
        <>
          {data.organizations
            .filter((item) => item.canManage)
            .map((item) => (
              <fieldset
                key={item.id}
                aria-label={item.name}
                className="flex items-center justify-between gap-3"
              >
                <span className="min-w-0 break-words text-body">{item.name}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setRenaming(item.id);
                    setName(item.name);
                    setError(null);
                  }}
                >
                  <Trans>Rename</Trans>
                </Button>
                {data.organizations.length > 1 ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={pending}
                    onClick={() => setDeleting(item)}
                  >
                    <Trans>Delete organization</Trans>
                  </Button>
                ) : null}
              </fieldset>
            ))}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
            className="space-y-2"
          >
            <label className="block text-body" htmlFor={nameInputId}>
              {renaming ? <Trans>Rename organization</Trans> : <Trans>Create organization</Trans>}
              <Input
                id={nameInputId}
                aria-label={t`Name`}
                value={name}
                maxLength={60}
                disabled={pending}
                onChange={(event) => setName(event.target.value)}
                className="mt-2"
              />
            </label>
            <div className="flex gap-2">
              <Button type="submit" disabled={pending || !name.trim()}>
                {renaming ? <Trans>Save</Trans> : <Trans>Create organization</Trans>}
              </Button>
              {renaming ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setRenaming(null);
                    setName("");
                  }}
                >
                  <Trans>Cancel</Trans>
                </Button>
              ) : null}
            </div>
          </form>
        </>
      ) : null}
      {deleting ? (
        <DeleteItemDialog
          item={deleting}
          noun="organization"
          description={
            <Trans>
              This permanently deletes all Spaces, bots, files and pages in this organization and
              cancels its subscriptions.
            </Trans>
          }
          onCancel={() => setDeleting(null)}
          onConfirm={async () => remove()}
        />
      ) : null}
      {error ? (
        <p role="alert" className="text-body text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
