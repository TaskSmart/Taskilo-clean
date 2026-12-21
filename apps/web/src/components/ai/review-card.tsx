import { useLingui } from "@lingui/react/macro";
import { Button, Spinner } from "@rakazo/ui-web";
import { CheckCircle2 } from "lucide-react";
import type { ReactNode } from "react";

/** Where a proposed change stands: waiting for review, confirmed, closed, or not readable. */
export type ReviewCardState =
  | { kind: "loading" }
  | { kind: "unavailable"; message: string }
  | { kind: "review"; title: string; action: string }
  | { kind: "closed"; title: string; note: string }
  | { kind: "done"; title: string; detail: string; note?: string; action?: string };

/**
 * A chat card for something the assistant proposed. Nothing is written until the person opens
 * the review and confirms it there; the card then shows what was saved.
 */
export function ReviewCard({
  state,
  onOpen,
  children,
  ...props
}: {
  state: ReviewCardState;
  onOpen: () => void;
  /** The open review, rendered by the workflow that owns it. */
  children?: ReactNode;
  "data-testid"?: string;
}) {
  const { t } = useLingui();
  return (
    <div
      data-testid={props["data-testid"]}
      className="grid w-full max-w-md justify-items-start gap-2 rounded-xl border border-border bg-card px-4 py-3"
    >
      {state.kind === "unavailable" ? (
        <p className="text-body-sm text-muted-foreground">{state.message}</p>
      ) : state.kind === "loading" ? (
        <Spinner aria-label={t`Loading…`} />
      ) : state.kind === "done" ? (
        <>
          <p role="status" className="flex items-center gap-2 text-label font-medium">
            <CheckCircle2 aria-hidden className="size-4 text-success" />
            {state.title}
          </p>
          <p className="text-body-sm text-muted-foreground">{state.detail}</p>
          {state.note ? <p className="text-body-sm text-muted-foreground">{state.note}</p> : null}
          {state.action ? (
            <Button variant="secondary" onClick={onOpen}>
              {state.action}
            </Button>
          ) : null}
        </>
      ) : state.kind === "closed" ? (
        <>
          <p className="text-label font-medium">{state.title}</p>
          <p role="status" className="text-body-sm text-muted-foreground">
            {state.note}
          </p>
        </>
      ) : (
        <>
          <p className="text-label font-medium">{state.title}</p>
          <Button variant="secondary" onClick={onOpen}>
            {state.action}
          </Button>
        </>
      )}
      {children}
    </div>
  );
}
