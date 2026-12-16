import type { LogoAvatarActivity, LogoAvatarReplyBeat } from "@rakazo/core";
import { logoAvatarStatusActivity } from "@rakazo/core";
import type { ReactNode } from "react";
import { createContext, startTransition, useContext, useEffect, useRef, useState } from "react";

export interface BotAvatarActivitySource {
  subscribe(listener: () => void): () => void;
  getActivity(botId: string, status?: string): LogoAvatarActivity;
  getReplyBeat?(botId: string): LogoAvatarReplyBeat | undefined;
}
const emptySource: BotAvatarActivitySource = {
  subscribe: () => () => {},
  getActivity: (_id, status) => logoAvatarStatusActivity(status),
};
const Activity = createContext<BotAvatarActivitySource>(emptySource);

/** The app supplies its own event store; shared UI owns no global session state. */
export function BotAvatarActivityProvider({
  source,
  children,
}: {
  source: BotAvatarActivitySource;
  children: ReactNode;
}) {
  return <Activity value={source}>{children}</Activity>;
}
/** Updates as a transition: a busy thread must not starve urgent work such as navigation. */
export function useBotAvatarActivity(
  identity: string | undefined,
  status?: string,
  trackReply = false,
) {
  const source = useContext(Activity);
  const [, setVersion] = useState(0);
  const activity =
    identity === undefined
      ? logoAvatarStatusActivity(status)
      : source.getActivity(identity, status);
  const replyBeat = identity && trackReply ? source.getReplyBeat?.(identity) : undefined;
  const rendered = useRef({ activity, replyBeat });
  rendered.current = { activity, replyBeat };
  useEffect(() => {
    if (identity === undefined) return;
    const refresh = () => {
      if (
        source.getActivity(identity, status) !== rendered.current.activity ||
        (trackReply && source.getReplyBeat?.(identity) !== rendered.current.replyBeat)
      )
        startTransition(() => setVersion((version) => version + 1));
    };
    const unsubscribe = source.subscribe(refresh);
    refresh();
    return unsubscribe;
  }, [source, identity, status, trackReply]);
  return { activity, replyBeat };
}
