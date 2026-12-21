import { useTimeout } from "@rakazo/chat-ui/hooks";
import { useEffect, useRef, useState } from "react";

type InboxBeat = {
  count: number;
  duration: number;
  typing?: boolean;
  scanning?: boolean;
  checklistRows?: number;
};

// Reveal the seeded conversation in order, including each result of the inbox sweep.
const beats: readonly InboxBeat[] = [
  { count: 1, duration: 500 },
  { count: 2, duration: 950 },
  { count: 2, typing: true, duration: 700 },
  { count: 3, duration: 1300 },
  { count: 4, scanning: true, duration: 2000 },
  { count: 6, checklistRows: 1, duration: 620 },
  { count: 6, checklistRows: 2, duration: 620 },
  { count: 6, checklistRows: 3, duration: 620 },
  { count: 6, duration: 780 },
  { count: 7, duration: 2350 },
  { count: 8, duration: 1150 },
  { count: 8, typing: true, duration: 750 },
  { count: 9, duration: 500 },
];

const botLineup = ["chief", "sales", "account", "talent", "expense", "bugs", "inbox"];
const botHold = 3200;
const autoplayThreshold = 0.65;

type PreviewVisibility = "hidden" | "partial" | "ready";

export function useInboxPreview({
  compact,
  showBot,
}: {
  compact: boolean;
  showBot: (id: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [motionEnabled, setMotionEnabled] = useState(false);
  const [visibility, setVisibility] = useState<PreviewVisibility>("hidden");
  const [replaying, setReplaying] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [stage, setStage] = useState(0);
  const [interrupted, setInterrupted] = useState(false);
  const [featuredBotId, setFeaturedBotId] = useState<string>();
  const end = beats.length + botLineup.length - 1;
  const finished = interrupted || stage >= (compact ? beats.length : end);
  const beat = motionEnabled && !finished ? beats[stage] : undefined;
  const lineupIndex = stage - beats.length;
  const lineupPending = !compact && stage >= beats.length - 1;
  const duration = lineupPending ? botHold : beat?.duration;
  const inView = replaying ? visibility !== "hidden" : visibility === "ready";

  useEffect(() => {
    setMotionEnabled(window.matchMedia("(prefers-reduced-motion: no-preference)").matches);
  }, []);

  useEffect(() => {
    if (finished || !frame.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) {
          setVisibility("hidden");
          return;
        }
        setVisibility(entry.intersectionRatio >= autoplayThreshold ? "ready" : "partial");
      },
      { threshold: [0, autoplayThreshold] },
    );
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [finished]);

  useTimeout(
    () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setInterrupted(true);
        return;
      }
      if (!compact) {
        const nextBot = botLineup[lineupIndex + 1];
        if (nextBot) {
          setFeaturedBotId(nextBot);
          showBot(nextBot);
        } else if (stage === 0) {
          setFeaturedBotId("inbox");
        }
      }
      setStage(compact && stage === beats.length - 1 ? end : stage + 1);
    },
    motionEnabled && inView && !finished && !(lineupPending && hovered) ? (duration ?? null) : null,
    stage,
  );

  return {
    frame,
    beat,
    motionEnabled,
    finished,
    featuredBotId: compact ? undefined : featuredBotId,
    setHovered,
    scrollStage: motionEnabled ? (interrupted ? "end" : stage) : null,
    replay: () => {
      setReplaying(true);
      setStage(0);
      setInterrupted(false);
      setFeaturedBotId("inbox");
    },
    stop: () => {
      if (!finished) setInterrupted(true);
    },
  };
}
