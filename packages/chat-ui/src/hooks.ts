import type { BotAvatarSet, CoachActivityTarget } from "@rakazo/contracts";
import { parseBotAvatarValue } from "@rakazo/contracts";
import type { CoachWorkout, ListSearchOptions, LogoAvatarReplyBeat } from "@rakazo/core";
import {
  avatarSharedTimeMs,
  botLookWithTaskiloType,
  checkCoachSets,
  coachActivityProgress,
  coachExerciseBlocks,
  coachStrengthKcal,
  listSearch,
  newBotLook,
  TASKILO_REPLY_BEAT_MS,
} from "@rakazo/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";

/**
 * Calls `callback` once, `ms` after mount. A new `ms` or `restartKey` starts the wait again and
 * `null` cancels it; the latest callback runs, and nothing runs after unmount.
 */
export function useTimeout(callback: () => void, ms: number | null, restartKey?: unknown): void {
  const fire = useEffectEvent(callback);
  useEffect(() => {
    if (ms === null) return;
    const timer = setTimeout(() => fire(), ms);
    return () => clearTimeout(timer);
  }, [ms, restartKey]);
}

/** `Date.now()`, refreshed every `ms` while it is not `null` and at once when it resumes. */
export function useNow(ms: number | null): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (ms === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

export function useCoachSession(entry: CoachWorkout, submit: (value: CoachWorkout) => void) {
  const [details, setDetails] = useState(!entry.name);
  const [selected, setSelected] = useState<number>();
  const [editing, setEditing] = useState<number>();
  const [energy, setEnergy] = useState(false);
  const blocks = coachExerciseBlocks(entry);
  const firstOpen = blocks.find((block) => block.completed < block.sets.length)?.start;
  const open = selected ?? firstOpen;
  const done = blocks.filter((block) => block.completed === block.sets.length).length;
  const kcal = coachStrengthKcal(entry);
  function check(start: number, count: number, complete: boolean) {
    const next = checkCoachSets(entry, start, count, complete, Date.now());
    if (next === entry) return;
    setEditing(undefined);
    setSelected(undefined);
    submit(next);
  }
  function toggle(start: number) {
    setSelected(open === start ? -1 : start);
    setEditing(undefined);
  }

  return {
    details,
    setDetails,
    editing,
    setEditing,
    energy,
    setEnergy,
    blocks,
    open,
    done,
    kcal,
    check,
    toggle,
  };
}

/** The timer is shared by every interactive Coach activity screen. */
export function useCoachActivity(target: CoachActivityTarget) {
  const [startedAt, setStartedAt] = useState<number>();
  const [pausedSeconds, setPausedSeconds] = useState(0);
  const [reps, setReps] = useState(0);
  const now = useNow(startedAt === undefined ? null : 250);
  const elapsed =
    pausedSeconds + (startedAt === undefined ? 0 : Math.max(0, now - startedAt) / 1_000);
  const bound = (seconds: number) => {
    if (target.mode === "countdown") return Math.min(seconds, target.minutes * 60);
    if (target.mode === "intervals")
      return Math.min(
        seconds,
        target.rounds * target.workSeconds + (target.rounds - 1) * target.restSeconds,
      );
    return seconds;
  };
  const progress = coachActivityProgress(target, bound(Math.floor(elapsed)));
  const secondsNow = () =>
    bound(
      pausedSeconds + (startedAt === undefined ? 0 : Math.max(0, Date.now() - startedAt) / 1_000),
    );

  function toggle() {
    if (startedAt === undefined) setStartedAt(Date.now());
    else {
      setPausedSeconds(secondsNow());
      setStartedAt(undefined);
    }
  }

  return {
    elapsed: bound(elapsed),
    progress,
    running: startedAt !== undefined && !progress.finished,
    reps,
    setReps,
    toggle,
    secondsNow,
  };
}

/** A list filtered by a search box's query, with the query state the box binds to. */
export function useListSearch<T>(items: readonly T[], options: ListSearchOptions<T>) {
  const [query, setQuery] = useState("");
  return { query, setQuery, ...listSearch(items, query, options) };
}

/** Plays the same reply gesture used in chat once when a character is picked. */
export function useBotAvatarPreview() {
  const nextId = useRef(0);
  const [beat, setBeat] = useState<LogoAvatarReplyBeat>();
  useTimeout(() => setBeat(undefined), beat ? TASKILO_REPLY_BEAT_MS : null, beat);

  function play(value: string) {
    if (parseBotAvatarValue(value).kind !== "taskilo") {
      setBeat(undefined);
      return;
    }
    setBeat({ id: ++nextId.current, startedAt: avatarSharedTimeMs() });
  }

  return { beat, play };
}

/** Keep each family's draft while comparing looks. A late account read only sets the initial choice. */
export function useNewBotLook(accountSet: BotAvatarSet) {
  const [seed] = useState(newBotLook);
  const [picked, setPicked] = useState<BotAvatarSet>();
  const [colors, setColors] = useState(() => ({
    organic: seed.color,
    rakazo: botLookWithTaskiloType(),
  }));
  const preview = useBotAvatarPreview();
  const avatarSet = picked ?? accountSet;
  const color = colors[avatarSet];
  return {
    avatarSet,
    input: { id: seed.id, color, ...(picked && { chosenAvatarSet: picked }) },
    beat: preview.beat,
    chooseSet(next: BotAvatarSet) {
      setPicked(next);
      preview.play(colors[next]);
    },
    chooseColor(value: string) {
      setPicked(avatarSet);
      setColors((previous) => ({ ...previous, [avatarSet]: value }));
      preview.play(value);
    },
  };
}

export { useVoiceCatalog, voiceLanguages } from "./use-voice-catalog.js";
