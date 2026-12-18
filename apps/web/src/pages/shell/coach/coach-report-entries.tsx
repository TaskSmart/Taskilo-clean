import { useLingui } from "@lingui/react/macro";
import { coachReportFromSources } from "@rakazo/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@rakazo/ui-web";
import { ListIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";

const CoachRecordDialog = lazy(() => import("./coach-record-dialog"));

/** Opens a saved report's records in the ordinary Coach editor, outside the page sandbox. */
export function CoachReportEntries({ sources }: { sources?: Record<string, unknown> }) {
  const { i18n } = useLingui();
  const [open, setOpen] = useState<string>();
  const report = coachReportFromSources(sources);
  if (!report?.botId || report.entries.length === 0) return null;
  const botId = report.botId;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" aria-label={report.labels.entries} />}
        >
          <ListIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {report.entries.map((entry) => (
            <DropdownMenuItem key={entry.id} onClick={() => setOpen(entry.id)}>
              <span className="text-muted-foreground">
                {i18n.date(`${entry.date}T00:00:00`, { month: "short", day: "numeric" })}
              </span>
              {entry.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {open ? (
        <Suspense>
          <CoachRecordDialog botId={botId} id={open} onClose={() => setOpen(undefined)} />
        </Suspense>
      ) : null}
    </>
  );
}
