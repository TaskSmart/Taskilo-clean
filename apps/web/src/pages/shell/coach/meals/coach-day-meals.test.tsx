// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CoachDayMeals } from "./coach-day-meals";

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: String.raw }) }));
vi.mock("../../../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    coach: { entries: { queryOptions: ({ input }: { input: unknown }) => input } },
  }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ kind }: { kind: string }) => ({
    data: {
      entries:
        kind === "meal"
          ? []
          : [
              {
                id: "plan",
                entry: {
                  kind: "planned_meal",
                  name: "Rice",
                  servings: 1,
                  recipeServings: 2,
                  items: [
                    {
                      name: "Rice",
                      portion: "200 g",
                      kcal: 600,
                      protein: null,
                      carbs: null,
                      fat: null,
                    },
                  ],
                },
              },
            ],
    },
  }),
}));

it("opens the planned portion for review separately from its recipe details", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const log = vi.fn();
  const open = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<CoachDayMeals botId="bot" date="2026-12-01" onLog={log} onOpen={open} />),
    );
    expect(host.textContent).toContain("300 kcal");
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Review and log Rice"]')?.click(),
    );
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "plan" }));
    expect(open).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
