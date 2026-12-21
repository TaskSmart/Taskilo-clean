import { Trans, useLingui } from "@lingui/react/macro";
import { signInProviders } from "@rakazo/contracts";
import {
  credentialIssue,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  passwordStrength,
  signupRequiresEmailVerification,
  suggestEmailCorrection,
} from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
  Label,
  TASKILO_MARK_URL,
} from "@rakazo/ui-web";
import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuthLanguage } from "../../components/account/AuthLanguage";
import { PasskeySignIn, usePasskeySignIn } from "../../components/account/PasskeySignIn";

import { SocialSignInButtons } from "../../components/account/SocialSignInButtons";

import { authClient } from "../../lib/auth/auth";

import type { AuthCapabilities } from "../../lib/auth/auth-capabilities";

import { fetchAuthCapabilities } from "../../lib/auth/auth-capabilities";

import { newAccountDestination, signInNext } from "../../lib/auth/sign-in-next";

import { holdSsoAutoStart, ssoAutoStartAllowed } from "../../lib/auth/sso-auto-start";

import { runSsoFlow } from "../../lib/auth/sso-flow";

import { desktopBridge } from "../../lib/platform/desktop";

import { clearSpaceSelection } from "../../lib/query/rpc";

import { authErrorText, credentialIssueText } from "../../lib/query/user-error";
import "./Auth.css";

type AuthMode = "in" | "up" | "forgot";

const fieldClass = "mt-2";

const CODE_LENGTH = 6;

export const submitClass = "mt-3 w-full";

export function AuthPage({
  mode,
  at,
  admin = false,
}: {
  mode: AuthMode;
  /** Where the form lives when another screen shows it in place of sign-in's own address. */
  at?: string;
  admin?: boolean;
}) {
  const { t } = useLingui();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const chooserPath = at ?? (mode === "up" ? "/sign-up" : "/sign-in");
  const emailStep = location.pathname === `${chooserPath}/email`;
  const next = signInNext(searchParams.get("next"));
  // Switching between sign-in and sign-up keeps where the person was going; a form shown in place
  // of sign-in also keeps the rest of its own address, such as a page app's Space.
  const kept = new URLSearchParams(at ? searchParams : undefined);
  kept.delete("error");
  if (next) kept.set("next", next);
  else kept.delete("next");
  const nextQuery = kept.toString() ? `?${kept}` : "";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [name, setName] = useState("");
  const [emailBlurred, setEmailBlurred] = useState(false);
  const [warnedEmail, setWarnedEmail] = useState<string | null>(null);
  const emailSuggestion = mode === "up" ? suggestEmailCorrection(email) : null;
  const [error, setError] = useState<string | null>(() => {
    const code = searchParams.get("error");
    if (!code) return null;
    return authErrorText({ code }, t`Could not continue`);
  });
  const [pending, setPending] = useState(false);
  const entering = useRef(false);
  const passkey = usePasskeySignIn({ onSignedIn: enterApp, onError: setError });
  const [resetSent, setResetSent] = useState(false);
  // Signup triggers a session refresh that remounts the anonymous auth page.
  const sent = resetSent || searchParams.get("verify") === "email";
  const [reset, setReset] = useState<AuthCapabilities | null>(null);
  const showAccountSwitch = !admin && (mode !== "in" || reset?.registrationOpen !== false);
  const [capabilityError, setCapabilityError] = useState(false);
  const [capabilityAttempt, setCapabilityAttempt] = useState(0);
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const useCode = Boolean(reset?.passwordAuth && reset.emailCode) && mode !== "forgot";
  // A blank password asks for an emailed code, so code-only accounts need no toggle.
  const codeMode = useCode && !password;
  const codeStep = useCode && codeSent;
  const confirmPassword = mode === "up" && !codeMode && !codeStep;
  const mismatch = confirmPassword && password !== confirmation;
  const strength = confirmPassword && password ? passwordStrength(password, email) : null;
  useEffect(() => {
    setConfirmation("");
  }, [mode]);
  const providers = reset && !admin ? signInProviders(reset) : [];
  const chooser = Boolean(
    reset?.passwordAuth && providers.length > 0 && !emailStep && mode !== "forgot" && !codeStep,
  );
  // The chooser and the email step share a card. A server with no providers keeps today's form.
  const presented = Boolean(
    reset?.passwordAuth && providers.length > 0 && mode !== "forgot" && !sent && !codeStep,
  );
  const passwordFieldId = mode === "in" ? "current-password" : "new-password";
  const title =
    sent || codeStep ? (
      <Trans>Check your email</Trans>
    ) : admin ? (
      <Trans>Admin sign in</Trans>
    ) : presented && mode === "in" ? (
      <Trans>Welcome back</Trans>
    ) : mode === "in" ? (
      <Trans>Sign in</Trans>
    ) : mode === "up" ? (
      <Trans>Create your account</Trans>
    ) : (
      <Trans>Reset your password</Trans>
    );
  useEffect(() => {
    setReset(null);
    setCapabilityError(false);
    let active = true;
    void fetchAuthCapabilities()
      .then((capabilities) => {
        if (active) setReset(capabilities);
      })
      .catch(() => {
        if (active) setCapabilityError(true);
      });
    return () => {
      // Do not abort on unmount: a guard redirect that bounces through this
      // page only mounts it for a render or two, and the cancelled fetch then
      // surfaces as a failed request. `active` drops the result; the request
      // keeps its own time bound.
      active = false;
    };
  }, [mode, capabilityAttempt]);
  // A server whose only way in is one provider starts it at once, on sign-up too since a first
  // visit lands there, but never after the provider sent back an error. Desktop keeps the click,
  // as its sign-in opens a window.
  const onlyProvider =
    (mode === "in" || (mode === "up" && reset?.registrationOpen !== false)) &&
    reset &&
    !reset.passwordAuth &&
    providers.length === 1 &&
    (!reset.sso || reset.sso.availability === "available") &&
    !searchParams.has("error") &&
    !desktopBridge()
      ? providers[0]?.id
      : undefined;
  useEffect(() => {
    // The hold also keeps this from starting twice; when it cannot be saved, nothing starts.
    if (onlyProvider && ssoAutoStartAllowed() && holdSsoAutoStart()) {
      void signInWithProvider(onlyProvider);
    }
  }, [onlyProvider]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!reset?.passwordAuth) return;
    if (mismatch) return;
    if (codeStep) {
      // An unfinished code would spend one of the code's three attempts.
      if (code.length === CODE_LENGTH) await verifyCode(code);
      return;
    }
    const issue = credentialIssue({
      email,
      password: mode === "forgot" || codeMode ? undefined : password,
    });
    if (issue) {
      setError(credentialIssueText(issue));
      return;
    }
    if (emailSuggestion && warnedEmail !== email) {
      setWarnedEmail(email);
      setEmailBlurred(true);
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (mode === "forgot") {
        if (!reset?.passwordReset || !reset.resetUrl) {
          setError(t`Password recovery is not configured for this server`);
          return;
        }
        const result = await authClient.requestPasswordReset({
          email: email.trim(),
          redirectTo: reset.resetUrl,
        });
        if (result.error) {
          setError(authErrorText(result.error, t`Could not send reset email`));
          return;
        }
        setResetSent(true);
        return;
      }
      const trimmedEmail = email.trim();
      if (codeMode) {
        const request = await authClient.emailOtp.sendVerificationOtp({
          email: trimmedEmail,
          type: "sign-in",
        });
        if (request.error) {
          setError(authErrorText(request.error, t`Could not continue`));
          return;
        }
        setCode("");
        setCodeSent(true);
        return;
      }
      const result =
        mode === "up"
          ? await authClient.signUp.email({
              email: trimmedEmail,
              password,
              name: name || trimmedEmail.split("@")[0] || "User",
            })
          : await authClient.signIn.email({ email: trimmedEmail, password });
      if (result.error) {
        setError(authErrorText(result.error, t`Could not continue`));
        return;
      }
      if (mode === "up" && signupRequiresEmailVerification(result.data)) {
        setSearchParams({ verify: "email", ...(next ? { next } : {}) });
        return;
      }
      enterApp();
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      if (!entering.current) setPending(false);
    }
  }
  async function verifyCode(otp: string) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const trimmedEmail = email.trim();
      const result = await authClient.signIn.emailOtp({
        email: trimmedEmail,
        otp,
        // Only used when this creates the account.
        name: mode === "up" ? name || trimmedEmail.split("@")[0] || "User" : undefined,
      });
      if (result.error) {
        setError(authErrorText(result.error, t`Could not continue`));
        setCode("");
        return;
      }
      enterApp();
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      if (!entering.current) setPending(false);
    }
  }
  function enterApp() {
    if (!admin) clearSpaceSelection();
    // The routes move a signed-in user on once the session refetch lands. Navigating
    // first beats it, so the guards bounce through sign-in and the shell.
    entering.current = true;
    setPending(true);
  }
  async function signInAsDemo(account: { email: string; password: string }) {
    setPending(true);
    setError(null);
    try {
      const result = await authClient.signIn.email(account);
      if (result.error) {
        setError(authErrorText(result.error, t`Could not continue`));
        return;
      }
      // Sign-up sends a signed-in user to new-account onboarding; the demo account already exists.
      if (mode === "up") navigate(`/sign-in${nextQuery}`, { replace: true });
      enterApp();
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      if (!entering.current) setPending(false);
    }
  }
  function leaveCodeStep() {
    setCodeSent(false);
    setCode("");
    setError(null);
  }
  async function signInWithProvider(provider: string) {
    setError(null);
    try {
      const result = await runSsoFlow(
        (disableRedirect, callbackURL) =>
          authClient.signIn.social({
            disableRedirect,
            provider,
            newUserCallbackURL: callbackURL(newAccountDestination(next)),
            callbackURL: callbackURL(next ?? "/app"),
            errorCallbackURL: callbackURL(at ? `${at}${nextQuery}` : "/sign-in"),
          }),
        ["/app", "/onboarding", "/integrations/setup", "/sign-in", ...(next ? [next] : [])],
        providers.find((option) => option.id === provider)?.systemBrowser,
      );
      if (result.error) setError(authErrorText(result.error, t`Could not continue`));
    } catch {
      setError(t`Could not continue`);
    }
  }
  if (!sent && !reset && !capabilityError) {
    return <div className="h-full bg-background" />;
  }
  if (!sent && mode === "up" && reset?.registrationOpen === false) {
    return <Navigate to={`/sign-in${nextQuery}`} replace />;
  }
  return (
    <AuthFrame
      onSubmit={submit}
      title={title}
      surface={admin || presented}
      leading={
        presented && emailStep ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => {
              setError(null);
              if (location.state?.authChooser) navigate(-1);
              else navigate(`${chooserPath}${nextQuery}`, { replace: true });
            }}
          >
            <ChevronLeft />
            <Trans>Back</Trans>
          </Button>
        ) : null
      }
    >
      {sent ? (
        <div className="w-full text-center">
          <Link to={`/sign-in${nextQuery}`} className="font-medium text-foreground">
            <Trans>Back to sign in</Trans>
          </Link>
        </div>
      ) : (
        <>
          {!admin && mode !== "forgot" ? <AuthLanguage /> : null}
          {capabilityError ? (
            <div role="alert" className="w-full text-center">
              <p>
                <Trans>Could not load sign-in options</Trans>
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCapabilityAttempt((attempt) => attempt + 1)}
              >
                <Trans>Retry</Trans>
              </Button>
            </div>
          ) : null}
          {admin && reset && !reset.passwordAuth ? (
            <p role="alert" className="text-center text-body-sm text-muted-foreground">
              <Trans>Email sign-in is unavailable on this server.</Trans>
            </p>
          ) : null}
          {!admin && !reset?.passwordAuth && mode !== "forgot" ? (
            <SocialSignInButtons
              providers={providers}
              disabled={pending}
              onPress={(providerId) => void signInWithProvider(providerId)}
            />
          ) : null}
          {error && !reset?.passwordAuth ? (
            <p
              role="alert"
              className="mx-auto mt-4 w-full max-w-sm text-center text-body-sm text-destructive"
            >
              {error}
            </p>
          ) : null}
          {chooser ? (
            <>
              <SocialSignInButtons
                providers={providers}
                disabled={pending || passkey.pending}
                onPress={(providerId) => void signInWithProvider(providerId)}
                onEmail={() => {
                  setError(null);
                  navigate(`${chooserPath}/email${nextQuery}`, { state: { authChooser: true } });
                }}
                onPasskey={mode === "in" && passkey.supported ? passkey.start : undefined}
              />
              {error ? (
                <p
                  role="alert"
                  className="mx-auto mt-4 w-full max-w-sm text-center text-body-sm text-destructive"
                >
                  {error}
                </p>
              ) : null}
              {showAccountSwitch ? (
                <p className="mt-8 text-center text-muted-foreground">
                  {mode === "in" ? (
                    <>
                      <Trans>Don’t have an account?</Trans>{" "}
                      <Link to={`/sign-up${nextQuery}`} className="font-medium text-foreground">
                        <Trans>Sign up</Trans>
                      </Link>
                    </>
                  ) : (
                    <>
                      <Trans>Already have an account?</Trans>{" "}
                      <Link to={`/sign-in${nextQuery}`} className="font-medium text-foreground">
                        <Trans>Sign in</Trans>
                      </Link>
                    </>
                  )}
                </p>
              ) : null}
            </>
          ) : null}
          {reset?.passwordAuth && !chooser ? (
            <>
              {mode === "up" && !codeStep ? (
                <div className="mb-4 w-full">
                  <Label htmlFor="name" className="text-muted-foreground">
                    <Trans>Name</Trans>
                  </Label>
                  <Input
                    id="name"
                    name="name"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t`Your name`}
                    size="xl"
                    className={fieldClass}
                  />
                </div>
              ) : null}
              {codeStep ? (
                <div className="flex w-full justify-center">
                  <InputOTP
                    aria-label={t({ message: "Code", context: "email sign-in" })}
                    maxLength={CODE_LENGTH}
                    pattern={"^\\d+$"}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    value={code}
                    onChange={setCode}
                    onComplete={(value: string) => void verifyCode(value)}
                  >
                    <InputOTPGroup>
                      {[0, 1, 2, 3, 4, 5].map((index) => (
                        <InputOTPSlot
                          key={index}
                          index={index}
                          className="size-12 text-heading3 first:rounded-l-xl last:rounded-r-xl"
                        />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                </div>
              ) : (
                <div className="w-full">
                  <Label htmlFor="email" className="text-muted-foreground">
                    <Trans>Email</Trans>
                  </Label>
                  <Input
                    id="email"
                    name="email"
                    autoComplete={mode === "in" ? "username webauthn" : "username"}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setEmailBlurred(false);
                    }}
                    onBlur={() => setEmailBlurred(true)}
                    placeholder={t`Your email address`}
                    type="email"
                    required
                    size="xl"
                    className={fieldClass}
                  />
                  {emailSuggestion && emailBlurred ? (
                    <p role="status" className="mt-2 text-body text-warning">
                      <Trans>
                        Did you mean{" "}
                        <button
                          type="button"
                          className="font-medium underline"
                          onClick={() => setEmail(emailSuggestion)}
                        >
                          {emailSuggestion}
                        </button>
                        ?
                      </Trans>
                    </p>
                  ) : null}
                </div>
              )}
              {mode !== "forgot" && !codeStep ? (
                <FieldGroup className="mt-4 gap-4">
                  <Field>
                    <div className="flex flex-wrap items-center justify-between gap-x-2">
                      <FieldLabel htmlFor={passwordFieldId} className="px-0 text-muted-foreground">
                        <Trans>Password</Trans>
                      </FieldLabel>
                      {mode === "up" ? (
                        <span id="password-strength" role="status" className="text-body-sm">
                          {strength === "weak" ? (
                            <span className="text-destructive">{t`Weak`}</span>
                          ) : strength === "medium" ? (
                            <span className="text-warning">{t`Medium`}</span>
                          ) : strength === "strong" ? (
                            <span className="text-success">{t`Strong`}</span>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                    <Input
                      id={passwordFieldId}
                      name="password"
                      autoComplete={mode === "in" ? "current-password" : "new-password"}
                      value={password}
                      aria-describedby={strength ? "password-strength" : undefined}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (!e.target.value) setConfirmation("");
                      }}
                      placeholder={t`Password`}
                      type="password"
                      required={!useCode}
                      minLength={mode === "up" ? MIN_PASSWORD_LENGTH : undefined}
                      maxLength={MAX_PASSWORD_LENGTH}
                      size="xl"
                    />
                    {!admin && mode === "in" && reset?.passwordReset ? (
                      <div className="mt-2 text-right text-body">
                        <Link
                          to={`/forgot-password${at && next ? `?next=${encodeURIComponent(next)}` : ""}`}
                          className="font-medium text-foreground"
                        >
                          <Trans>Forgot password?</Trans>
                        </Link>
                      </div>
                    ) : null}
                  </Field>
                  {confirmPassword ? (
                    <Field>
                      <div className="flex flex-wrap items-center justify-between gap-x-2">
                        <FieldLabel
                          htmlFor="confirm-password"
                          className="px-0 text-muted-foreground"
                        >
                          <Trans>Confirm password</Trans>
                        </FieldLabel>
                        <span
                          id="password-match"
                          role="status"
                          className={
                            mismatch ? "text-body-sm text-destructive" : "text-body-sm text-success"
                          }
                        >
                          {confirmation &&
                            (mismatch ? t`Passwords do not match` : t`Passwords match`)}
                        </span>
                      </div>
                      <Input
                        id="confirm-password"
                        type="password"
                        autoComplete="new-password"
                        placeholder={t`Confirm password`}
                        value={confirmation}
                        onChange={(e) => setConfirmation(e.target.value)}
                        required
                        aria-invalid={confirmation ? mismatch : undefined}
                        aria-describedby="password-match"
                        maxLength={MAX_PASSWORD_LENGTH}
                        size="xl"
                      />
                    </Field>
                  ) : null}
                </FieldGroup>
              ) : null}
              {error ? (
                <p role="alert" className="mt-3 w-full text-body text-destructive">
                  {error}
                </p>
              ) : null}
              <Button
                type="submit"
                size="xl"
                disabled={pending || mismatch || (codeStep && code.length < CODE_LENGTH)}
                className={submitClass}
              >
                {pending ? (
                  <Trans>Working…</Trans>
                ) : codeMode ? (
                  <Trans>Continue</Trans>
                ) : mode === "in" ? (
                  <Trans>Sign in</Trans>
                ) : mode === "forgot" ? (
                  <Trans>Send reset link</Trans>
                ) : (
                  <Trans>Create account</Trans>
                )}
              </Button>
              {!admin && mode === "in" && !codeStep ? (
                <PasskeySignIn
                  autoFillOnly={presented}
                  disabled={pending}
                  className={submitClass}
                  onSignedIn={enterApp}
                  onError={setError}
                />
              ) : null}
              {!admin && reset?.demoAccount && mode !== "forgot" && !codeStep ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xl"
                  disabled={pending}
                  className={submitClass}
                  onClick={() => reset.demoAccount && void signInAsDemo(reset.demoAccount)}
                >
                  <Trans>Sign in with demo account</Trans>
                </Button>
              ) : null}
              {codeStep ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={pending}
                  className="mt-3 text-muted-foreground"
                  onClick={leaveCodeStep}
                >
                  <Trans>Back</Trans>
                </Button>
              ) : null}
              {!codeStep && showAccountSwitch ? (
                <p className="mt-8 text-center text-muted-foreground">
                  {mode === "in" ? (
                    <>
                      <Trans>Don’t have an account?</Trans>{" "}
                      <Link
                        to={`/sign-up${presented ? "/email" : ""}${nextQuery}`}
                        replace={presented}
                        state={location.state}
                        className="font-medium text-foreground"
                      >
                        <Trans>Sign up</Trans>
                      </Link>
                    </>
                  ) : mode === "up" ? (
                    <>
                      <Trans>Already have an account?</Trans>{" "}
                      <Link
                        to={`/sign-in${presented ? "/email" : ""}${nextQuery}`}
                        replace={presented}
                        state={location.state}
                        className="font-medium text-foreground"
                      >
                        <Trans>Sign in</Trans>
                      </Link>
                    </>
                  ) : (
                    <Link to={`/sign-in${nextQuery}`} className="font-medium text-foreground">
                      <Trans>Back to sign in</Trans>
                    </Link>
                  )}
                </p>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </AuthFrame>
  );
}

export function PasswordResetPage() {
  const { t } = useLingui();
  const [params] = useSearchParams();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState<string | null>(
    params.get("error") || !params.get("token") ? t`This reset link is invalid or expired` : null,
  );
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const token = params.get("token");
    if (!token) return;
    if (password !== confirmation) {
      setError(t`Passwords do not match`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) {
        setError(authErrorText(result.error, t`Could not reset password`));
        return;
      }
      setComplete(true);
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      setPending(false);
    }
  }
  return (
    <AuthFrame onSubmit={submit} title={<Trans>Choose a new password</Trans>}>
      {complete ? (
        <div role="status" className="w-full text-center">
          <p className="text-heading3">
            <Trans>Password updated</Trans>
          </p>
          <Link to="/sign-in" className="mt-6 inline-block font-medium">
            <Trans>Sign in</Trans>
          </Link>
        </div>
      ) : (
        <>
          <PasswordField
            id="new-password"
            label={t`New password`}
            value={password}
            onChange={setPassword}
          />
          <PasswordField
            id="confirm-password"
            label={t`Confirm password`}
            value={confirmation}
            onChange={setConfirmation}
            className="mt-4"
          />
          {error ? (
            <p role="alert" className="mt-3 w-full text-body text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            size="xl"
            disabled={pending || !params.get("token")}
            className={submitClass}
          >
            {pending ? <Trans>Working…</Trans> : <Trans>Reset password</Trans>}
          </Button>
          <Link to="/sign-in" className="mt-6 font-medium">
            <Trans>Back to sign in</Trans>
          </Link>
        </>
      )}
    </AuthFrame>
  );
}

export function AuthFrame({
  title,
  onSubmit,
  children,
  surface = true,
  leading,
}: {
  surface?: boolean;
  leading?: React.ReactNode;
  title: React.ReactNode;
  onSubmit: (event: React.FormEvent) => void;
  children: React.ReactNode;
}) {
  const server = desktopBridge()?.server;
  return (
    <div className="taskilo-auth relative flex min-h-full flex-col overflow-hidden bg-background text-foreground">
      <div className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
        <form
          data-surface={surface || undefined}
          onSubmit={onSubmit}
          className="relative flex w-full max-w-[460px] flex-col items-center rounded-xl border border-border bg-card px-6 py-8 shadow-sm sm:px-10 sm:py-10"
        >
          {leading}
          <div className="flex items-center gap-2" role="img" aria-label="Taskilo">
            <img
              src={TASKILO_MARK_URL}
              alt=""
              className="size-12 object-contain"
              draggable={false}
            />
            <span className="text-heading3 font-semibold tracking-[0.18em] text-foreground">
              TASKILO
            </span>
          </div>
          <h1
            aria-live="polite"
            className="mb-8 mt-8 text-center text-heading2 font-semibold tracking-tight sm:text-display"
          >
            {title}
          </h1>
          <div className="w-full">{children}</div>
        </form>
      </div>
      {server ? (
        <div className="flex justify-center pb-6">
          <Button
            type="button"
            variant="text"
            size="sm"
            onClick={() => void bestEffort("open desktop server setup", server.change())}
          >
            <Trans>Change server</Trans>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  className = "",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <div className={`w-full ${className}`}>
      <Label htmlFor={id} className="text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        name={id}
        autoComplete="new-password"
        type="password"
        required
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={MAX_PASSWORD_LENGTH}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        size="xl"
        className={fieldClass}
      />
    </div>
  );
}
