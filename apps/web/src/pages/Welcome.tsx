import { Trans } from "@lingui/react/macro";
import { buttonVariants, TASKILO_MARK_URL } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { WindowChrome } from "../components/WindowChrome";
import { fetchAuthCapabilities } from "../lib/auth/auth-capabilities";
import "./Welcome.css";

export function WelcomePage() {
  const [registrationOpen, setRegistrationOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchAuthCapabilities().then(
      (capabilities) => {
        if (active) setRegistrationOpen(capabilities.registrationOpen !== false);
      },
      () => {
        if (active) setRegistrationOpen(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <div
      className="relative grid min-h-full place-items-center bg-background px-6 py-16 text-foreground"
      data-rakazo-surface="welcome"
    >
      <div className="app-drag absolute inset-x-0 top-0 flex px-5 py-[18px]">
        <WindowChrome />
      </div>
      <main className="w-full max-w-2xl text-center">
        <h1 className="inline-flex items-center gap-3 text-display font-semibold sm:gap-4">
          <img
            src={TASKILO_MARK_URL}
            alt=""
            draggable={false}
            className="welcome-mark size-12 shrink-0 sm:size-14"
          />
          Taskilo
        </h1>
        <p className="mx-auto mt-4 max-w-prose text-pretty text-body text-muted-foreground">
          <Trans>Give a bot a task and follow its progress.</Trans>
        </p>
        <div className="mx-auto mt-8 flex w-full max-w-xs flex-col justify-center gap-3 sm:max-w-none sm:flex-row">
          {registrationOpen && (
            <Link
              to="/sign-up"
              className={buttonVariants({ size: "xl", className: "app-no-drag" })}
            >
              <Trans>Create an account</Trans>
            </Link>
          )}
          <Link
            to="/sign-in"
            className={buttonVariants({
              size: "xl",
              variant: registrationOpen ? "outline" : "default",
              className: "app-no-drag",
            })}
          >
            <Trans>Sign in</Trans>
          </Link>
        </div>
      </main>
    </div>
  );
}
