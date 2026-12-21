import { useLingui } from "@lingui/react/macro";
import type { CoachDiagram, CoachGuide } from "@rakazo/contracts";
import { CoachVideo } from "@rakazo/contracts";
import { coachDiagramLines, coachExerciseDrawings, ensureAiDataConsent } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useState } from "react";
import { ActivityIndicator, Image, Linking, View } from "react-native";
import Svg, { Circle, Polyline } from "react-native-svg";
import { useMobileTokens } from "../../../lib/native/native";
import { queryClient, rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { promptAiConsent } from "../../../lib/settings/ai-consent";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { MenuPicker } from "../../ui/menu-picker";
import { CoachField } from "../coach-native-fields";
import { mealPhoto } from "../coach-native-meal";

type Props = { botId: string; exerciseId: string; name: string };

function Diagram({ drawing }: { drawing: CoachDiagram }) {
  const tokens = useMobileTokens();
  return (
    <Svg width="100%" height={164} viewBox="0 0 204 100">
      {coachDiagramLines(drawing).map(({ cx, cy }, i) => (
        <Circle key={`head${i}`} cx={cx} cy={cy} r={5} fill={tokens.foreground} />
      ))}
      {coachDiagramLines(drawing)
        .flatMap(({ body, arm }) => [body, arm])
        .map((points, i) => (
          <Polyline
            key={i}
            points={points}
            stroke={tokens.foreground}
            strokeWidth={4}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        ))}
    </Svg>
  );
}

export function NativeGuide(props: Props) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingsGroup>
        <SettingsRow
          title={t`Exercise guide`}
          chevron={open ? "down" : "right"}
          onPress={() => setOpen(!open)}
        />
      </SettingsGroup>
      {open ? <GuideFields {...props} /> : null}
    </>
  );
}
function GuideFields({ botId, exerciseId, name }: Props) {
  const { t } = useLingui();
  const query = rpcQuery("coach/guide", { botId, exerciseId });
  const result = useScreenQuery(query);
  const catalog = useScreenQuery(rpcQuery("coach/catalog", { botId, query: name, offset: 0 }));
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
    save: async () => mealPhoto("library", 720),
    onSaved: (jpeg) => {
      if (jpeg) update({ picture: { kind: "photo", jpeg } });
    },
  });
  const draw = useSave({
    save: async (_: undefined, send) => {
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => send("aiConsent/status", { botId, uses: ["model"] }),
        allow: (review) => send("aiConsent/allow", review),
        prompt: promptAiConsent,
      });
      return send("coach/drawExercise", { botId, name }, { timeoutMs: 50000 });
    },
    onSaved: (drawing) => update({ picture: { kind: "diagram", drawing } }),
  });
  const save = useSave({
    save: (next: { revision: number; guide: CoachGuide }, send) =>
      send("coach/saveGuide", {
        botId,
        exerciseId,
        guide: next.guide,
        expectedRevision: next.revision,
      }),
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
      <SettingsGroup>
        <SettingsRow title={result.error.message} />
      </SettingsGroup>
    ) : (
      <ActivityIndicator />
    );
  return (
    <View style={{ gap: 12 }}>
      {photo?.kind === "photo" ? (
        <Image
          source={{ uri: `data:image/jpeg;base64,${photo.jpeg}` }}
          resizeMode="contain"
          style={{ height: 184 }}
          accessibilityLabel={name}
        />
      ) : photo?.kind === "diagram" ? (
        <Diagram drawing={photo.drawing} />
      ) : null}
      <SettingsGroup>
        {instructions ? <SettingsRow title={t`Instructions`} detail={instructions} /> : null}
        {url.success ? (
          <SettingsRow
            title={t`Open video`}
            detail={new URL(url.data).hostname}
            onPress={() => void bestEffort("open exercise video", Linking.openURL(url.data))}
          />
        ) : null}
        <SettingsRow
          title={t`Choose photo`}
          disabled={pending}
          onPress={() => choose.run(undefined)}
        />
        <MenuPicker
          label={t`Diagram library`}
          value=""
          choices={[
            { key: "", label: t`Choose` },
            { key: "squat", label: t`Squat` },
            { key: "lunge", label: t`Lunge` },
            { key: "push-up", label: t`Push-up` },
          ]}
          onChange={(key) => {
            const drawing = Object.hasOwn(coachExerciseDrawings, key)
              ? coachExerciseDrawings[key]
              : undefined;
            if (!pending && drawing)
              update({
                picture: {
                  kind: "diagram",
                  drawing,
                },
              });
          }}
        />
        <SettingsRow
          title={draw.pending ? t`Drawing…` : t`Draw with Coach AI`}
          detail={t`Uses the exercise name only. Review the illustration before saving.`}
          disabled={pending}
          onPress={() => draw.run(undefined)}
        />
        {photo ? (
          <SettingsRow
            title={t`Remove picture`}
            disabled={pending}
            onPress={() => update({ picture: undefined })}
          />
        ) : null}
      </SettingsGroup>
      <CoachField
        label={t`Video link`}
        placeholder="https://"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        value={guide.video ?? ""}
        editable={!pending}
        maxLength={2048}
        onChangeText={(video) => update({ video: video || undefined })}
      />
      <SettingsGroup footer={invalid ? t`Use an HTTPS video link.` : problem?.message}>
        <SettingsRow
          title={t`Save guide`}
          disabled={!draft || pending || invalid}
          onPress={() => {
            if (draft) save.run(draft);
          }}
        />
      </SettingsGroup>
    </View>
  );
}
