import { useLingui } from "@lingui/react/macro";
import { isServerUnreachable } from "@rakazo/core";
import { useRouter } from "expo-router";
import { errorText } from "../../../lib/api/user-error";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { NativeReviewCard } from "../../review/native-review-card";

/** A menu Coach drafted in chat: nothing is planned until it is reviewed and saved. */
export function NativeMenuDraftCard({
  botId,
  messageId,
  draftId,
  name,
}: {
  botId: string;
  messageId: string;
  draftId: string;
  name: string;
}) {
  const { t } = useLingui();
  const input = { botId, messageId, draftId };
  const menu = useScreenQuery(rpcQuery("coach/nutrition/reviewMenu", input));
  const router = useRouter();
  const status = menu.data?.status;
  return (
    <NativeReviewCard
      state={
        menu.error
          ? {
              kind: "unavailable",
              title: name,
              message: isServerUnreachable(menu.error)
                ? errorText(menu.error)
                : t`This draft is unavailable.`,
            }
          : !menu.data
            ? { kind: "loading", title: name }
            : status === "saved" || status === "superseded"
              ? { kind: "done", title: t`Menu saved`, detail: menu.data.name }
              : status === "open"
                ? { kind: "review", title: menu.data.name, action: t`Review menu` }
                : {
                    kind: "closed",
                    title: name,
                    note:
                      status === "expired"
                        ? t`This draft expired. Ask Coach for a new one.`
                        : t`Draft discarded`,
                  }
      }
      onOpen={() =>
        router.push({
          pathname: "/coach",
          params: { botId, draftMessageId: messageId, draftId, draftKind: "menu" },
        })
      }
    />
  );
}
