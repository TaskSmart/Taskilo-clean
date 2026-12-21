import type { CoachMapRequest, CoachMapResult, MessageBlock } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { createContext, useContext, useMemo, useState } from "react";

type MapMessage = { id: string; role: string; blocks: readonly MessageBlock[] };
type Sources = { placeNumber?: number; places?: string; route?: string };
type Answer = { places?: CoachMapResult; route?: CoachMapResult };

function cardKey(messageId: string, request: CoachMapRequest) {
  const { intent, query, kilometers, startingPoint, placeNumber } = request;
  return JSON.stringify([messageId, intent, query, kilometers, startingPoint, placeNumber]);
}

function sourceCards(messages: readonly MapMessage[], answers: ReadonlyMap<string, Answer>) {
  const links = new Map<string, Sources>();
  let places: string | undefined;
  let route: string | undefined;
  for (const message of messages) {
    if (message.role !== "bot") continue;
    for (const block of message.blocks) {
      if (block.kind !== "coach_summary" || !block.map) continue;
      const { intent } = block.map;
      const key = cardKey(message.id, block.map);
      const answer = answers.get(key);
      links.set(key, { placeNumber: block.map.placeNumber, places, route });
      if (
        intent === "search" ||
        intent === "gym" ||
        intent === "park" ||
        intent === "restaurant" ||
        intent === "trail" ||
        (intent === "directions" && !block.map.placeNumber && (!answer?.route || answer.places))
      )
        places = key;
      if (intent === "run" || intent === "walk" || intent === "directions" || answer?.route)
        route = key;
    }
  }
  return links;
}

function ordinalPlace(
  sources: Sources | undefined,
  answers: ReadonlyMap<string, Answer> | undefined,
) {
  const { places, placeNumber } = sources ?? {};
  if (places && placeNumber) return answers?.get(places)?.places?.places[placeNumber - 1];
}

function useMapSession(messages: readonly MapMessage[]) {
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer>>(() => new Map());
  const links = useMemo(() => sourceCards(messages, answers), [messages, answers]);
  const [bindings, setBindings] = useState<ReadonlyMap<string, string>>(() => new Map());
  let newBindings: Map<string, string> | undefined;
  for (const [key, sources] of links) {
    if (bindings.has(key)) continue;
    const id = ordinalPlace(sources, answers)?.id;
    if (id) {
      newBindings ??= new Map(bindings);
      newBindings.set(key, id);
    }
  }
  if (newBindings) setBindings(newBindings);
  return {
    answers,
    links,
    bindings: newBindings ?? bindings,
    remember(key: string, result: CoachMapResult, takenFromList: boolean) {
      setAnswers((current) => {
        const answer = current.get(key);
        const next = new Map(current);
        next.set(key, {
          places: takenFromList
            ? answer?.places
            : result.status !== "choose_origin" && result.places.length && !result.route
              ? result
              : undefined,
          route: result.route ? result : undefined,
        });
        return next;
      });
    },
    forget(key: string) {
      setAnswers((current) => {
        if (!current.has(key)) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      });
    },
  };
}

const MapSession = createContext<ReturnType<typeof useMapSession> | null>(null);
export const CoachMapMessageId = createContext<string | null>(null);

export function CoachMapSession({
  children,
  messages,
}: {
  children: ReactNode;
  messages: readonly MapMessage[];
}) {
  const session = useMapSession(messages);
  return <MapSession.Provider value={session}>{children}</MapSession.Provider>;
}

export function useCoachMapFollowup(request: CoachMapRequest) {
  const session = useContext(MapSession);
  const messageId = useContext(CoachMapMessageId);
  const key = messageId ? cardKey(messageId, request) : undefined;
  const sources = key ? session?.links.get(key) : undefined;
  const place = ordinalPlace(sources, session?.answers);
  const lastRoute = sources?.route ? session?.answers.get(sources.route)?.route : undefined;
  return {
    selected: key && place?.id === session?.bindings.get(key) ? place : undefined,
    lastRoute,
    remember(result: CoachMapResult, takenFromList: boolean) {
      if (key) session?.remember(key, result, takenFromList);
    },
    forget() {
      const source = request.intent === "route_steps" ? sources?.route : key;
      if (source) session?.forget(source);
    },
  };
}
