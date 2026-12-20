import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachKind, RpcOutput } from "@rakazo/contracts";
import { coachDate, coachEntryTitle } from "@rakazo/core";
import { Button, SectionHeading, Spinner } from "@rakazo/ui-web";
import {
  BatteryMedium,
  Bell,
  CalendarDays,
  Download,
  Dumbbell,
  HeartPulse,
  Library,
  Settings2,
  TrendingUp,
} from "lucide-react";
import { Notice } from "../../../components/Notice";
import { CoachTextField } from "./coach-fields";
import { Summary } from "./coach-kinds";
import { CoachLinks } from "./coach-links";

export function CoachOverview({
  date,
  setDate,
  stat,
  loading,
  planError,
  planReady,
  planName,
  resume,
  open,
  onWorkout,
  onNutrition,
  onProgress,
  onPreferences,
  onImporting,
  onReminders,
}: {
  date: string;
  setDate: (next: string) => void;
  stat?: RpcOutput<"coach/today">;
  loading: boolean;
  planError: Error | null;
  planReady: boolean;
  planName?: string;
  resume?: CoachEntry;
  open: (kind: CoachKind) => void;
  onWorkout: () => void;
  onNutrition: () => void;
  onProgress: () => void;
  onPreferences: () => void;
  onImporting: () => void;
  onReminders: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 items-end gap-2">
          <CoachTextField
            label={t`Date`}
            value={date}
            type="date"
            onChange={(next) => {
              if (next) setDate(next);
            }}
          />
          {date !== coachDate() ? (
            <Button variant="secondary" onClick={() => setDate(coachDate())}>{t`Today`}</Button>
          ) : null}
        </div>
        {resume || planReady ? (
          <div className="grid min-w-0 gap-1 sm:justify-items-end">
            {resume || planName ? (
              <SectionHeading className="wrap-anywhere">
                {resume ? coachEntryTitle(resume) : planName}
              </SectionHeading>
            ) : null}
            <Button onClick={onWorkout}>
              <Dumbbell />
              {resume
                ? t`Resume workout`
                : planName
                  ? t`Open training plan`
                  : t`Build your training plan`}
            </Button>
          </div>
        ) : null}
      </div>
      {planError && !resume ? <Notice tone="error">{planError.message}</Notice> : null}
      {loading ? <Spinner aria-label={t`Loading…`} /> : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Summary
          label={t`Workouts`}
          value={stat ? String(stat.completedWorkouts) : "—"}
          onClick={() => open("workout")}
        />
        <Summary
          label={t`Cardio`}
          value={stat?.cardioMinutes ? t`${stat.cardioMinutes} min` : "—"}
          onClick={() => open("cardio")}
        />
        <Summary
          label={t`Nutrition`}
          value={
            stat?.knownItems
              ? t`${stat.includesEstimates ? "≈ " : ""}${Math.round(stat.kcal)} kcal`
              : "—"
          }
          onClick={onNutrition}
        />
        <Summary
          label={t`Health & steps`}
          value={stat?.steps == null ? "—" : new Intl.NumberFormat().format(stat.steps)}
          onClick={() => open("steps")}
        />
        <Summary
          label={t`Water`}
          value={
            stat?.target?.waterMl
              ? t`${stat.waterMl ?? 0} of ${stat.target.waterMl} ml`
              : stat?.waterMl
                ? t`${stat.waterMl} ml`
                : "—"
          }
          onClick={() => open("water")}
        />
        <Summary
          label={t`Sleep`}
          value={
            stat?.sleepMinutes == null
              ? "—"
              : t`${Math.floor(stat.sleepMinutes / 60)} h ${stat.sleepMinutes % 60} min`
          }
          onClick={() => open("sleep")}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="grid gap-2">
          <SectionHeading>{t`Training`}</SectionHeading>
          <CoachLinks
            links={[
              {
                label: t`Progress`,
                icon: TrendingUp,
                onClick: onProgress,
              },
              {
                label: t`Exercise library`,
                icon: Library,
                onClick: () => open("exercise"),
              },
              {
                label: t`Scheduled runs`,
                icon: CalendarDays,
                onClick: () => open("run_session"),
              },
            ]}
          />
        </section>
        <section className="grid content-start gap-2">
          <SectionHeading>{t`Wellness`}</SectionHeading>
          <CoachLinks
            links={[
              { label: t`Check-ins`, icon: HeartPulse, onClick: () => open("check_in") },
              { label: t`Recovery`, icon: BatteryMedium, onClick: () => open("recovery") },
            ]}
          />
        </section>
      </div>
      <section className="grid gap-2">
        <SectionHeading>{t`Settings`}</SectionHeading>
        <CoachLinks
          links={[
            { label: t`Reminders`, icon: Bell, onClick: onReminders },
            {
              label: t`Coach preferences`,
              icon: Settings2,
              onClick: onPreferences,
            },
            { label: t`Import history`, icon: Download, onClick: onImporting },
          ]}
        />
      </section>
    </div>
  );
}
