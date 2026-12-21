import { useLayoutEffect, useRef } from "react";
import type { DemoBot } from "../demo";
import { LandingBotAvatar } from "./LandingBotAvatar";

type BotRow = Pick<DemoBot, "id" | "name" | "time" | "preview">;

export function ProductDemoBotList({
  bots,
  activeId,
  featuredBotId,
  onSelect,
}: {
  bots: BotRow[];
  activeId: string;
  featuredBotId?: string;
  onSelect: (id: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const previous = useRef({ featuredBotId, positions: new Map<string, number>() });
  const featuredBot = bots.find((bot) => bot.id === featuredBotId);
  const orderedBots = featuredBot
    ? [featuredBot, ...bots.filter((bot) => bot !== featuredBot)]
    : bots;

  useLayoutEffect(() => {
    if (!list.current) return;
    const elements = [...list.current.querySelectorAll<HTMLButtonElement>("[data-preview-bot]")];
    const rows = elements.map((row) => ({
      row,
      id: row.dataset.previewBot ?? "",
      top: row.offsetTop,
    }));
    const before = previous.current;
    previous.current = { featuredBotId, positions: new Map(rows.map(({ id, top }) => [id, top])) };
    if (
      before.featuredBotId === featuredBotId ||
      !window.matchMedia("(prefers-reduced-motion: no-preference)").matches
    ) {
      return;
    }

    const animations: Animation[] = [];
    for (const { row, top, id } of rows) {
      const distance = (before.positions.get(id) ?? top) - top;
      if (!distance) continue;
      animations.push(
        row.animate([{ translate: `0 ${distance}px` }, { translate: "0 0" }], {
          duration: 520,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }),
      );
    }
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, [bots, featuredBotId]);

  return (
    <div ref={list} className="product-demo__bot-list">
      {orderedBots.map((bot) => (
        <button
          key={bot.id}
          type="button"
          className={`product-demo__bot-row${bot.id === activeId ? " is-active" : ""}`}
          data-preview-bot={bot.id}
          aria-pressed={bot.id === activeId}
          onClick={() => onSelect(bot.id)}
        >
          <LandingBotAvatar botId={bot.id} size={38} animated />
          <span className="product-demo__bot-copy">
            <span className="product-demo__bot-meta">
              <span className="product-demo__bot-name">{bot.name}</span>
              <span className="product-demo__bot-time">{bot.time}</span>
            </span>
            <span className="product-demo__bot-preview">{bot.preview}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
