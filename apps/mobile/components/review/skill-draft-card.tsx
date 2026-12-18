import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { NativeReviewCard } from "./native-review-card";

export type SkillDraftBlock = Extract<MessageBlock, { kind: "skill_draft" }>;

/** A skill drafted from a recorded demonstration: it is kept only once reviewed and saved. */
export function NativeSkillDraftCard({ block }: { block: SkillDraftBlock }) {
  const { t } = useLingui();
  const router = useRouter();
  const name = block.name || block.goal.slice(0, 80);
  return (
    <NativeReviewCard
      state={
        block.status === "saved"
          ? { kind: "done", title: t`Skill saved`, detail: name, action: t`View skill` }
          : { kind: "review", title: name, action: t`Review skill` }
      }
      onOpen={() => router.push({ pathname: "/skill-draft", params: { skillId: block.skillId } })}
    />
  );
}
