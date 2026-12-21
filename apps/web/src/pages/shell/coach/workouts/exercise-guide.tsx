import { useLingui } from "@lingui/react/macro";
import type { CoachDiagram, CoachGuide } from "@rakazo/contracts";
import { CoachVideo } from "@rakazo/contracts";
import { coachDiagramLines, coachExerciseDrawings, ensureAiDataConsent } from "@rakazo/core";
import { Button, Field, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { promptDataConsent } from "../../../../lib/calls/voice-consent";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { CoachTextField } from "../coach-fields";
import { jpegForEstimate } from "../coach-meal-form";

type Props = { botId: string; exerciseId: string; name: string };

function Diagram({ drawing, name }: { drawing: CoachDiagram; name: string }) {
  return (
    <svg className="max-h-48 w-full" viewBox="0 0 204 100" role="img">
      <title>{name}</title>
      {coachDiagramLines(drawing).map(({ cx, cy, body, arm }, i) => (
        <g key={i}>
          <circle cx={cx} cy={cy} r={5} fill="currentColor" />
          {[body, arm].map((points, j) => (
            <polyline
              key={j}
              points={points}
              stroke="currentColor"
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

export function ExerciseGuide(props: Props) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-body-sm font-medium">{t`Exercise guide`}</summary>
      {open ? <GuideFields {...props} /> : null}
    </details>
  );
}
function GuideFields({ botId, exerciseId, name }: Props) {
  const { t } = useLingui();
  const id = useId();
  const libraryId = useId();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const query = queries.coach.guide.queryOptions({ input: { botId, exerciseId } });
  const result = useQuery(query);
  const catalog = useQuery(
    queries.coach.catalog.queryOptions({ input: { botId, query: name, offset: 0 } }),
  );
  const [draft, setDraft] = useState<{ revision: number; guide: CoachGuide }>();
  const current = draft ?? result.data;
  const guide = current?.guide;
  const photo = guide?.picture;
  const url = CoachVideo.safeParse(guide?.video);
  const update = (patch: Partial<CoachGuide>) => {
    if (current) setDraft({ ...current, guide: { ...current.guide, ...patch } });
  };
  const instructions = catalog.data?.exercises
    .find((item) => item.id === exerciseId)
    ?.instructions.join(" ");

  const choose = useSave({
    save: (file: File) => jpegForEstimate(file, 720),
    onSaved: (jpeg) => update({ picture: { kind: "photo", jpeg } }),
  });
  const draw = useSave({
    save: async (_: undefined, rpc) => {
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => rpc.aiConsent.status({ botId, uses: ["model"] }),
        allow: (review) => rpc.aiConsent.allow(review),
        prompt: promptDataConsent,
      });
      return rpc.coach.drawExercise({ botId, name });
    },
    onSaved: (drawing) => update({ picture: { kind: "diagram", drawing } }),
  });
  const save = useSave({
    save: (next: { revision: number; guide: CoachGuide }, rpc) =>
      rpc.coach.saveGuide({
        botId,
        exerciseId,
        guide: next.guide,
        expectedRevision: next.revision,
      }),
    stale: [query.queryKey],
    onSaved: (saved) => {
      queryClient.setQueryData(query.queryKey, saved);
      setDraft(undefined);
    },
  });
  const pending = draw.pending || save.pending || choose.pending;
  const problem = save.error ?? draw.error ?? choose.error ?? result.error;
  const invalid = Boolean(guide?.video && !url.success);

  if (!guide)
    return result.error ? (
      <Notice tone="error">{result.error.message}</Notice>
    ) : (
      <p>{t`Loading…`}</p>
    );
  return (
    <fieldset disabled={pending} className="mt-3 grid gap-3">
      {photo?.kind === "photo" ? (
        <img
          src={`data:image/jpeg;base64,${photo.jpeg}`}
          className="max-h-52 w-full object-contain"
          alt={name}
        />
      ) : photo?.kind === "diagram" ? (
        <Diagram drawing={photo.drawing} name={name} />
      ) : null}
      {instructions ? <p className="text-body-sm">{instructions}</p> : null}
      {url.success ? (
        <a
          className="break-all text-body-sm underline"
          href={url.data}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t`Open video`}{" "}
          <span className="text-muted-foreground">{new URL(url.data).hostname}</span>
        </a>
      ) : null}
      <Field>
        <FieldLabel htmlFor={id}>{t`Choose photo`}</FieldLabel>
        <Input
          id={id}
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) choose.run(file);
            event.currentTarget.value = "";
          }}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={libraryId}>{t`Diagram library`}</FieldLabel>
        <OptionSelect
          id={libraryId}
          value="none"
          options={[
            { value: "none", label: t`Choose` },
            { value: "squat", label: t`Squat` },
            { value: "lunge", label: t`Lunge` },
            { value: "push-up", label: t`Push-up` },
          ]}
          onValueChange={(key) => {
            const drawing = Object.hasOwn(coachExerciseDrawings, key)
              ? coachExerciseDrawings[key]
              : undefined;
            if (drawing)
              update({
                picture: {
                  kind: "diagram",
                  drawing,
                },
              });
          }}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => draw.run(undefined)}>
          {draw.pending ? t`Drawing…` : t`Draw with Coach AI`}
        </Button>
        {photo ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => update({ picture: undefined })}
          >{t`Remove picture`}</Button>
        ) : null}
      </div>
      <p className="text-body-sm text-muted-foreground">{t`Uses the exercise name only. Review the illustration before saving.`}</p>
      <CoachTextField
        label={t`Video link`}
        value={guide.video ?? ""}
        maxLength={2048}
        onChange={(video) => update({ video: video || undefined })}
      />
      {invalid || problem ? (
        <Notice tone="error">{invalid ? t`Use an HTTPS video link.` : problem?.message}</Notice>
      ) : null}
      <Button
        type="button"
        disabled={!draft || pending || invalid}
        onClick={() => {
          if (draft) save.run(draft);
        }}
      >{t`Save guide`}</Button>
    </fieldset>
  );
}
