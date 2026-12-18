import { Trans, useLingui } from "@lingui/react/macro";
import type {
  BotSecretMetadata,
  LoginFieldInput,
  SettingsScope,
  VaultStructuredForm,
} from "@rakazo/contracts";
import {
  BotSecretName,
  commandVariableName,
  commandVariableProblem,
  emptyLoginFields,
  encodeLoginSecret,
  isSitelessAuth,
  LOGIN_FIELD_LIMIT,
  structuredVaultValue,
  vaultItemSubtitle,
} from "@rakazo/contracts";
import { Button, Input, OptionSelect } from "@rakazo/ui-web";
import type { ComponentProps } from "react";
import { useEffect, useId, useState } from "react";
import { VaultStructuredFields } from "../../components/vault-structured-fields";
import { useSave } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";

type ReadableCredentialAuth = NonNullable<BotSecretMetadata["auth"]>;
type CredentialAuthType = ReadableCredentialAuth["type"];

const fieldLabelClass = "mt-3 block text-body-sm text-muted-foreground";

/** A command variable has no site, so its destination carries no origin. */
function credentialDestination(name: string, origin: string, auth: ReadableCredentialAuth) {
  return isSitelessAuth(auth.type) ? { name, auth } : { name, origin, auth };
}

export function BotCredentialsSection(props: ComponentProps<typeof BotCredentialsEditor>) {
  return (
    <BotCredentialsEditor
      key={JSON.stringify([props.botId, props.vaultScope, props.vaultSpaceId])}
      {...props}
    />
  );
}

function BotCredentialsEditor({
  botId,
  vaultScope,
  vaultSpaceId,
  onReveal,
}: {
  botId?: string;
  vaultScope?: SettingsScope;
  vaultSpaceId?: string | null;
  onReveal?: (name: string) => void;
}) {
  const { t } = useLingui();
  const ids = useId();
  const [secrets, setSecrets] = useState<BotSecretMetadata[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  type CredentialChange =
    | { kind: "add" }
    | { kind: "replace"; secret: BotSecretMetadata }
    | { kind: "remove"; name: string };
  const { pending: busy, run } = useSave({
    save: async (action: CredentialChange, client) => {
      if (action.kind === "remove") return removeCredential(action.name, client);
      if (action.kind === "replace") return replaceCredential(action.secret, client);
      return addCredential(client);
    },
  });
  function submitAdd() {
    run({ kind: "add" });
  }
  function submitReplace(secret: BotSecretMetadata) {
    run({ kind: "replace", secret });
  }
  function confirmRemove(name: string) {
    run({ kind: "remove", name });
  }
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [origin, setOrigin] = useState("");
  const [authType, setAuthType] = useState<CredentialAuthType>("bearer");
  const [headerName, setHeaderName] = useState("");
  const [basicUsername, setBasicUsername] = useState("");
  const [replacing, setReplacing] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null);
  // Protected fields: held only in component state and cleared on every submit or cancel.
  const [loginValues, setLoginValues] = useState<LoginFieldInput[]>(emptyLoginFields);
  const [otp, setOtp] = useState("");
  const [value, setValue] = useState("");
  const [structured, setStructured] = useState<VaultStructuredForm>({});
  const [title, setTitle] = useState("");
  const [labelsOnly, setLabelsOnly] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    let active = true;
    (botId
      ? rpc.botSecrets.list({ botId })
      : rpc.vault.list({ scope: vaultScope }, { context: { spaceId: vaultSpaceId } })
    )
      .then((rows) => {
        if (!active) return;
        setSecrets(rows);
        setLoadFailed(false);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [botId, vaultScope, vaultSpaceId]);

  async function refresh() {
    try {
      setSecrets(
        await (botId
          ? rpc.botSecrets.list({ botId })
          : rpc.vault.list({ scope: vaultScope }, { context: { spaceId: vaultSpaceId } })),
      );
      setLoadFailed(false);
      return true;
    } catch {
      setLoadFailed(true);
      return false;
    }
  }

  function clearProtectedFields() {
    setValue("");
    setLoginValues(emptyLoginFields());
    setOtp("");
    setStructured({});
  }

  function authLabel(auth: ReadableCredentialAuth) {
    if (auth.type === "header") {
      const header = auth.name;
      return t`Header "${header}"`;
    }
    if (auth.type === "basic") {
      const username = auth.username;
      return t`Basic auth (${username})`;
    }
    if (auth.type === "card") return t`Card`;
    if (auth.type === "contact") return t`Contact`;
    if (auth.type === "login") return t`Website login`;
    if (auth.type === "command") return t`Command variable`;
    return t`Bearer token`;
  }

  function newAuth(): ReadableCredentialAuth {
    if (authType === "header") return { type: "header", name: headerName.trim() };
    if (authType === "basic") return { type: "basic", username: basicUsername.trim() };
    if (authType === "login") return { type: "login" };
    if (authType === "command") return { type: "command" };
    if (authType === "card" || authType === "contact") return { type: authType };
    return { type: "bearer" };
  }

  async function save(
    client: typeof rpc,
    destination: {
      name: string;
      origin?: string;
      auth: ReadableCredentialAuth;
    },
  ) {
    const secretValue = value;
    clearProtectedFields();
    setError(null);
    let plaintext: string;
    try {
      plaintext =
        destination.auth.type === "card" || destination.auth.type === "contact"
          ? structuredVaultValue(destination.auth.type, structured)
          : destination.auth.type === "login"
            ? encodeLoginSecret({ fields: loginValues, ...(otp.trim() ? { otp } : {}) })
            : secretValue;
    } catch {
      setError(t`Check the credential fields`);
      return false;
    }
    try {
      if (botId) await client.botSecrets.put({ botId, destination, value: plaintext });
      else
        await client.vault.put(
          {
            scope: vaultScope,
            destination: { ...destination, name: destination.name || undefined },
            value: plaintext,
            title,
            note,
          },
          { context: { spaceId: vaultSpaceId } },
        );
      if (!(await refresh())) {
        setError(t`Could not load credentials.`);
        return false;
      }
      return true;
    } catch (err) {
      setError(errorText(err, t`Could not save the credential`));
      return false;
    }
  }

  async function addCredential(client: typeof rpc) {
    if (busy || !canAdd) return;
    const saved = await save(client, credentialDestination(name.trim(), origin.trim(), newAuth()));
    if (!saved) return;
    setAdding(false);
    setTitle("");
    setNote("");
    setName("");
    setOrigin("");
    setAuthType("bearer");
    setHeaderName("");
    setBasicUsername("");
  }

  async function replaceCredential(secret: BotSecretMetadata, client: typeof rpc) {
    if (busy || !secret.auth) return;
    if (labelsOnly && !botId) {
      setError(null);
      try {
        await client.vault.put(
          {
            scope: vaultScope,
            destination: { name: secret.name, origin: secret.origin, auth: secret.auth },
            title,
            note,
          },
          { context: { spaceId: vaultSpaceId } },
        );
        await refresh();
        setReplacing(null);
      } catch (err) {
        setError(errorText(err, t`Could not save the credential`));
      }
      return;
    }
    const saved = await save(
      client,
      credentialDestination(secret.name, secret.origin, secret.auth),
    );
    if (saved) setReplacing(null);
  }

  async function removeCredential(secretName: string, client: typeof rpc) {
    if (busy) return;
    setError(null);
    try {
      if (botId) await client.botSecrets.remove({ botId, name: secretName });
      else
        await client.vault.remove(
          { scope: vaultScope, name: secretName },
          { context: { spaceId: vaultSpaceId } },
        );
      setConfirmingRemove(null);
      if (!(await refresh())) {
        setSecrets((prev) => prev?.filter((row) => row.name !== secretName) ?? null);
        setError(t`Could not load credentials.`);
      }
    } catch (err) {
      setError(errorText(err, t`Could not remove the credential`));
    }
  }

  const loginFields = (type: CredentialAuthType, testIdPrefix: string) =>
    type === "card" || type === "contact" ? (
      <VaultStructuredFields
        type={type}
        value={structured}
        onChange={setStructured}
        contacts={secrets?.filter((item) => item.auth?.type === "contact")}
      />
    ) : type === "login" ? (
      <div className="space-y-3">
        {loginValues.map((field, index) => (
          <div key={index} className="space-y-1.5">
            <Input
              aria-label={t`Label`}
              value={field.label}
              disabled={busy}
              data-testid={`${testIdPrefix}-field-label-${index}`}
              autoComplete="off"
              onChange={(event) =>
                setLoginValues((current) =>
                  current.map((row, at) =>
                    at === index ? { ...row, label: event.target.value } : row,
                  ),
                )
              }
            />
            <Input
              aria-label={field.label || t`Value`}
              type={field.hidden ? "password" : "text"}
              data-testid={
                index === 0
                  ? `${testIdPrefix}-username`
                  : index === 1
                    ? `${testIdPrefix}-value`
                    : `${testIdPrefix}-field-value-${index}`
              }
              autoComplete="new-password"
              spellCheck={false}
              value={field.value}
              disabled={busy}
              onChange={(event) =>
                setLoginValues((current) =>
                  current.map((row, at) =>
                    at === index ? { ...row, value: event.target.value } : row,
                  ),
                )
              }
            />
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-body">
                <input
                  type="checkbox"
                  checked={field.hidden}
                  disabled={busy}
                  aria-label={t`Hidden`}
                  onChange={(event) =>
                    setLoginValues((current) =>
                      current.map((row, at) =>
                        at === index ? { ...row, hidden: event.target.checked } : row,
                      ),
                    )
                  }
                />
                <Trans>Hidden</Trans>
              </label>
              {loginValues.length > 1 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    setLoginValues((current) => current.filter((_, at) => at !== index))
                  }
                >
                  <Trans>Remove</Trans>
                </Button>
              ) : null}
            </div>
          </div>
        ))}
        {loginValues.length < LOGIN_FIELD_LIMIT ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              setLoginValues((current) => [...current, { label: "", value: "", hidden: true }])
            }
          >
            <Trans>Add field</Trans>
          </Button>
        ) : null}
        <label htmlFor={`${ids}-${testIdPrefix}-otp`} className={fieldLabelClass}>
          <Trans>Authenticator key</Trans>
          <Input
            id={`${ids}-${testIdPrefix}-otp`}
            aria-label={t`Authenticator key`}
            data-testid={`${testIdPrefix}-otp`}
            type="password"
            autoComplete="new-password"
            value={otp}
            disabled={busy}
            onChange={(event) => setOtp(event.target.value)}
            className="mt-1.5"
          />
        </label>
      </div>
    ) : (
      <label htmlFor={`${ids}-${testIdPrefix}-value`} className={fieldLabelClass}>
        <Trans>Value</Trans>
        <Input
          id={`${ids}-${testIdPrefix}-value`}
          data-testid={`${testIdPrefix}-value`}
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="mt-1.5"
        />
      </label>
    );

  const valueReady = (type: CredentialAuthType) => {
    if (type === "card" || type === "contact") {
      try {
        structuredVaultValue(type, structured);
        return true;
      } catch {
        return false;
      }
    }
    if (type === "login") {
      try {
        encodeLoginSecret({ fields: loginValues, ...(otp.trim() ? { otp } : {}) });
        return true;
      } catch {
        return false;
      }
    }
    return value.length > 0;
  };

  const nameValid = BotSecretName.safeParse(name.trim()).success;
  // Shown live while a command variable is named, so a reserved name is caught before saving.
  const commandVariable =
    authType === "command" && nameValid ? `$${commandVariableName(name.trim())}` : null;
  const commandVariableError =
    commandVariable && commandVariableProblem(commandVariable.slice(1))
      ? t`${commandVariable} is reserved and cannot be used as a command variable. Choose another name.`
      : null;

  const canAdd =
    !busy &&
    (!botId || nameValid) &&
    (isSitelessAuth(authType) ? !commandVariableError : origin.trim().length > 0) &&
    (authType !== "header" || headerName.trim().length > 0) &&
    (authType !== "basic" || basicUsername.trim().length > 0) &&
    valueReady(authType);

  return (
    <section data-testid="bot-credentials" className="mt-5 border-t border-border/20 pt-4">
      <div className="text-body font-medium text-foreground">
        <Trans>Credentials</Trans>
      </div>
      {loadFailed ? (
        <p className="mt-3 text-body-sm text-destructive">
          <Trans>Could not load credentials.</Trans>
        </p>
      ) : null}
      {botId && secrets && secrets.length === 0 ? (
        <p data-testid="bot-credentials-empty" className="mt-3 text-body-sm text-muted-foreground">
          <Trans>No credentials saved for this bot.</Trans>
        </p>
      ) : null}
      {secrets?.length ? (
        <ul className="mt-3 space-y-2">
          {secrets.map((secret) => {
            const secretName = secret.name;
            const updated = new Date(secret.updatedAt).toLocaleDateString();
            // A readable auth on a name outside the current pattern cannot be replaced:
            // only the loose remove input accepts it, so show the unreadable row instead.
            const readableAuth =
              secret.auth !== null && BotSecretName.safeParse(secret.name).success
                ? secret.auth
                : null;
            return (
              <li
                key={secret.name}
                data-testid="bot-credential-row"
                className="rounded-lg border border-border/40 px-3 py-2.5"
              >
                <div className="truncate text-body font-medium text-foreground">
                  {secret.title || secret.name}
                </div>
                {vaultItemSubtitle(secret, {
                  apiKey: t`API key`,
                  expires: (date) => t`Expires ${date}`,
                }) ? (
                  <div className="break-all text-body-sm text-muted-foreground">
                    {vaultItemSubtitle(secret, {
                      apiKey: t`API key`,
                      expires: (date) => t`Expires ${date}`,
                    })}
                  </div>
                ) : null}
                {secret.note ? (
                  <p className="text-label text-muted-foreground">{secret.note}</p>
                ) : null}
                {readableAuth === null ? (
                  <div className="text-label text-destructive">
                    <Trans>These saved settings can't be read. Remove it and add it again.</Trans>
                    <span className="block text-muted-foreground">{t`Updated ${updated}`}</span>
                  </div>
                ) : (
                  <div className="text-label text-muted-foreground/70">
                    {authLabel(readableAuth)}
                    {readableAuth.type === "command" ? (
                      <code className="ml-1">${commandVariableName(secret.name)}</code>
                    ) : null}{" "}
                    <span className="block">{t`Updated ${updated}`}</span>
                  </div>
                )}
                {readableAuth !== null && replacing === secret.name ? (
                  <form
                    className="mt-1"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void submitReplace(secret);
                    }}
                  >
                    {!botId ? (
                      <>
                        <label htmlFor={`${ids}-title`} className={fieldLabelClass}>
                          <Trans>Title</Trans>
                          <Input
                            id={`${ids}-title`}
                            aria-label={t`Title`}
                            value={title}
                            maxLength={80}
                            onChange={(event) => setTitle(event.target.value)}
                          />
                        </label>
                        <label htmlFor={`${ids}-note`} className={fieldLabelClass}>
                          <Trans>Note</Trans>
                          <Input
                            id={`${ids}-note`}
                            aria-label={t`Note`}
                            value={note}
                            maxLength={200}
                            onChange={(event) => setNote(event.target.value)}
                          />
                        </label>
                      </>
                    ) : null}
                    {!labelsOnly ? loginFields(readableAuth.type, "credential-replace") : null}
                    <div className="mt-3 flex gap-2">
                      <Button
                        type="submit"
                        size="sm"
                        data-testid="credential-replace-save"
                        disabled={busy || (!labelsOnly && !valueReady(readableAuth.type))}
                      >
                        {labelsOnly ? <Trans>Save</Trans> : <Trans>Save new value</Trans>}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          clearProtectedFields();
                          setReplacing(null);
                        }}
                      >
                        <Trans>Cancel</Trans>
                      </Button>
                    </div>
                  </form>
                ) : confirmingRemove === secret.name ? (
                  <div className="mt-2">
                    <p className="text-body-sm text-foreground">
                      {botId ? (
                        <Trans>
                          Remove {secretName}? This bot will no longer be able to use it.
                        </Trans>
                      ) : (
                        <Trans>Remove {secretName}?</Trans>
                      )}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="text-destructive hover:text-destructive"
                        data-testid={`credential-remove-confirm-${secret.name}`}
                        disabled={busy}
                        onClick={() => void confirmRemove(secret.name)}
                      >
                        <Trans>Remove</Trans>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmingRemove(null)}
                      >
                        <Trans>Cancel</Trans>
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-1.5 flex gap-1">
                    {onReveal ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => onReveal(secret.name)}
                      >
                        <Trans>Reveal</Trans>
                      </Button>
                    ) : null}
                    {!botId && readableAuth ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          clearProtectedFields();
                          setTitle(secret.title ?? "");
                          setNote(secret.note ?? "");
                          setLabelsOnly(true);
                          setAdding(false);
                          setConfirmingRemove(null);
                          setReplacing(secret.name);
                        }}
                      >
                        <Trans>Edit details</Trans>
                      </Button>
                    ) : null}
                    {readableAuth !== null ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="-ms-2.5"
                        data-testid={`credential-replace-${secret.name}`}
                        disabled={busy}
                        onClick={() => {
                          clearProtectedFields();
                          setConfirmingRemove(null);
                          setAdding(false);
                          setLabelsOnly(false);
                          setTitle(secret.title ?? "");
                          setNote(secret.note ?? "");
                          setReplacing(secret.name);
                        }}
                      >
                        <Trans>Replace value</Trans>
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      data-testid={`credential-remove-${secret.name}`}
                      disabled={busy}
                      onClick={() => {
                        clearProtectedFields();
                        setReplacing(null);
                        setConfirmingRemove(secret.name);
                      }}
                    >
                      <Trans>Remove</Trans>
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-body-sm text-destructive">
          {error}
        </p>
      ) : null}
      {adding ? (
        <form
          data-testid="credential-add-form"
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitAdd();
          }}
        >
          {botId ? (
            <label htmlFor={`${ids}-name`} className={fieldLabelClass}>
              <Trans>Name</Trans>
              <Input
                id={`${ids}-name`}
                data-testid="credential-name"
                autoComplete="off"
                spellCheck={false}
                maxLength={64}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="github"
                className="mt-1.5"
              />
              <span className="mt-1 block text-label text-muted-foreground/70">
                <Trans>
                  Lowercase letters, numbers, hyphens and underscores, starting with a letter.
                </Trans>
              </span>
              {commandVariableError ? (
                <span
                  data-testid="credential-command-variable-error"
                  className="mt-1 block text-label text-destructive"
                >
                  {commandVariableError}
                </span>
              ) : commandVariable ? (
                <span
                  data-testid="credential-command-variable"
                  className="mt-1 block text-label text-muted-foreground"
                >
                  {t`Available to this bot's shell commands as ${commandVariable}`}
                </span>
              ) : null}
            </label>
          ) : (
            <>
              <label htmlFor={`${ids}-title`} className={fieldLabelClass}>
                <Trans>Title</Trans>
                <Input
                  id={`${ids}-title`}
                  aria-label={t`Title`}
                  value={title}
                  maxLength={80}
                  onChange={(event) => setTitle(event.target.value)}
                  className="mt-1.5"
                />
              </label>
              <label htmlFor={`${ids}-note`} className={fieldLabelClass}>
                <Trans>Note</Trans>
                <Input
                  id={`${ids}-note`}
                  aria-label={t`Note`}
                  value={note}
                  maxLength={200}
                  onChange={(event) => setNote(event.target.value)}
                  className="mt-1.5"
                />
              </label>
            </>
          )}
          {isSitelessAuth(authType) ? null : (
            <label htmlFor={`${ids}-origin`} className={fieldLabelClass}>
              <Trans>Site</Trans>
              <Input
                id={`${ids}-origin`}
                data-testid="credential-origin"
                autoComplete="off"
                spellCheck={false}
                value={origin}
                onChange={(event) => setOrigin(event.target.value)}
                placeholder="https://api.example.com"
                className="mt-1.5"
              />
            </label>
          )}
          <label htmlFor={`${ids}-auth`} className={fieldLabelClass}>
            <Trans>Type</Trans>
            <OptionSelect
              id={`${ids}-auth`}
              data-testid="credential-auth-type"
              className="mt-1.5 w-full"
              value={authType}
              onValueChange={(event) => {
                clearProtectedFields();
                setAuthType(event as CredentialAuthType);
              }}
              options={[
                { value: "bearer", label: t`Bearer token` },
                { value: "header", label: t`Custom header` },
                { value: "basic", label: t`Basic auth` },
                { value: "login", label: t`Website login` },
                { value: "command", label: t`Command variable` },
                ...(!botId
                  ? [
                      { value: "card", label: t`Card` },
                      { value: "contact", label: t`Contact` },
                    ]
                  : []),
              ]}
            />
          </label>
          {authType === "header" ? (
            <label htmlFor={`${ids}-header`} className={fieldLabelClass}>
              <Trans>Header name</Trans>
              <Input
                id={`${ids}-header`}
                data-testid="credential-header-name"
                autoComplete="off"
                spellCheck={false}
                value={headerName}
                onChange={(event) => setHeaderName(event.target.value)}
                placeholder="X-Api-Key"
                className="mt-1.5"
              />
            </label>
          ) : null}
          {authType === "basic" ? (
            <label htmlFor={`${ids}-basic-username`} className={fieldLabelClass}>
              <Trans>Username</Trans>
              <Input
                id={`${ids}-basic-username`}
                data-testid="credential-basic-username"
                autoComplete="off"
                spellCheck={false}
                value={basicUsername}
                onChange={(event) => setBasicUsername(event.target.value)}
                className="mt-1.5"
              />
            </label>
          ) : null}
          {loginFields(authType, "credential")}
          <div className="mt-3 flex gap-2">
            <Button type="submit" size="sm" data-testid="credential-add-save" disabled={!canAdd}>
              {busy ? <Trans>Saving…</Trans> : <Trans>Save credential</Trans>}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                clearProtectedFields();
                setAdding(false);
              }}
            >
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </form>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-3"
          data-testid="credential-add"
          onClick={() => {
            clearProtectedFields();
            setReplacing(null);
            setConfirmingRemove(null);
            setTitle("");
            setNote("");
            setName("");
            setLabelsOnly(false);
            setAdding(true);
          }}
        >
          <Trans>Add credential</Trans>
        </Button>
      )}
    </section>
  );
}
