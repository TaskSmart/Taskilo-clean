import type { SyntheticEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TaskiloUseCase, UseCaseCategory } from "../use-cases";
import { recommendUseCases, TASKILO_USE_CASES, USE_CASE_CATEGORIES } from "../use-cases";
import { LandingBotAvatar } from "./LandingBotAvatar";

type Props = {
  useCases?: TaskiloUseCase[];
};

type AnalyticsDetail = {
  event: string;
  properties?: Record<string, string | number | boolean>;
};

function capture(detail: AnalyticsDetail) {
  window.dispatchEvent(new CustomEvent("taskilo:analytics", { detail }));
}

function UseCaseCard({ item }: { item: TaskiloUseCase }) {
  return (
    <article className="use-case-card" data-category={item.category}>
      <div className="use-case-card__top">
        <div className="use-case-card__avatar-slot">
          <LandingBotAvatar
            botId={item.companionId}
            size={56}
            className="use-case-card__avatar"
            animated
          />
        </div>
        <span>{item.category}</span>
      </div>
      <h3>
        <a href={`/use-cases/${item.slug}/`}>{item.shortTitle}</a>
      </h3>
      <p>{item.description}</p>
      <dl className="use-case-card__facts">
        <div>
          <dt>Companion</dt>
          <dd>{item.companion}</dd>
        </div>
        <div>
          <dt>Setup</dt>
          <dd>{item.setupTime}</dd>
        </div>
      </dl>
      <a
        className="use-case-card__link"
        href={`/use-cases/${item.slug}/`}
        onClick={() =>
          capture({
            event: "use_case_opened",
            properties: { slug: item.slug, source: "library" },
          })
        }
      >
        Open playbook <span aria-hidden="true">→</span>
      </a>
    </article>
  );
}

export function UseCaseExplorer({ useCases = TASKILO_USE_CASES }: Props) {
  const [plannerInput, setPlannerInput] = useState("");
  const [submittedInput, setSubmittedInput] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<UseCaseCategory | "All">("All");
  const [motionPaused, setMotionPaused] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const motionLabel = motionPaused ? "Resume bot animations" : "Pause bot animations";

  useEffect(() => {
    const value = new URL(window.location.href).searchParams.get("q")?.trim();
    if (value) {
      setPlannerInput(value);
      setSubmittedInput(value);
    }
  }, []);

  const recommendations = useMemo(
    () => (submittedInput ? recommendUseCases(submittedInput, useCases, 3) : []),
    [submittedInput, useCases],
  );

  const visibleUseCases = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return useCases.filter((item) => {
      if (category !== "All" && item.category !== category) return false;
      if (!needle) return true;
      return [
        item.title,
        item.shortTitle,
        item.description,
        item.companion,
        item.apps.join(" "),
        item.keywords.join(" "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [category, search, useCases]);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          entry.target.toggleAttribute("data-animating", entry.intersectionRatio >= 0.5);
        }
      },
      { threshold: 0.5 },
    );
    for (const slot of grid.querySelectorAll(".use-case-card__avatar-slot")) {
      observer.observe(slot);
    }
    return () => observer.disconnect();
  }, [visibleUseCases]);

  const submitPlanner = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = plannerInput.trim();
    if (!value) return;
    setSubmittedInput(value);
    const url = new URL(window.location.href);
    url.searchParams.set("q", value);
    window.history.replaceState(null, "", url);
    capture({
      event: "use_case_plan_generated",
      properties: { query_length: value.length, result_count: 3 },
    });
  };

  return (
    <>
      <section className="use-case-planner" aria-labelledby="planner-heading">
        <div className="use-case-planner__copy">
          <h2 id="planner-heading">Workflow planner</h2>
          <p>Find a playbook for work you do regularly.</p>
        </div>
        <form className="use-case-planner__form" onSubmit={submitPlanner}>
          <label htmlFor="use-case-plan">Describe the work</label>
          <textarea
            id="use-case-plan"
            value={plannerInput}
            onChange={(event) => setPlannerInput(event.target.value)}
            placeholder="Check support email each morning and draft replies to urgent messages for my review."
            rows={4}
            maxLength={600}
            required
          />
          <div className="use-case-planner__form-footer">
            <span>{plannerInput.length}/600</span>
            <button className="button button--primary" type="submit">
              Build my plan
            </button>
          </div>
        </form>
      </section>

      {submittedInput && (
        <section
          className="use-case-results"
          aria-labelledby="use-case-results-heading"
          aria-live="polite"
        >
          <div className="use-case-results__heading">
            <div>
              <p className="use-case-eyebrow">Recommended starting points</p>
              <h2 id="use-case-results-heading">A safe plan for “{submittedInput}”</h2>
            </div>
            <p>
              Start with the closest playbook, then adjust its apps, permissions, routine, and
              approval boundary inside Taskilo.
            </p>
          </div>
          <div className="use-case-results__grid">
            {recommendations.map((item, index) => (
              <article className="use-case-result" key={item.slug}>
                <div className="use-case-result__rank">0{index + 1}</div>
                <LandingBotAvatar botId={item.companionId} size={48} />
                <div>
                  <p>{item.companion}</p>
                  <h3>{item.shortTitle}</h3>
                  <span>{item.outcome}</span>
                </div>
                <a
                  href={`/use-cases/${item.slug}/?source=planner`}
                  onClick={() =>
                    capture({
                      event: "use_case_opened",
                      properties: {
                        slug: item.slug,
                        source: "planner",
                        rank: index + 1,
                      },
                    })
                  }
                >
                  View plan <span aria-hidden="true">→</span>
                </a>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="use-case-library" aria-labelledby="use-case-library-heading">
        <div className="use-case-library__heading">
          <div>
            <p className="use-case-eyebrow">Ready-to-configure playbooks</p>
            <h2 id="use-case-library-heading">Start with work people already delegate.</h2>
          </div>
          <label className="use-case-search">
            <span className="sr-only">Search playbooks</span>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="6.5" />
              <path d="m16 16 4 4" />
            </svg>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search work, apps, or roles"
            />
          </label>
        </div>
        <fieldset className="use-case-filters" aria-label="Filter playbooks by category">
          <button
            type="button"
            className={category === "All" ? "is-active" : undefined}
            aria-pressed={category === "All"}
            onClick={() => setCategory("All")}
          >
            All
          </button>
          {USE_CASE_CATEGORIES.map((item) => (
            <button
              type="button"
              className={category === item ? "is-active" : undefined}
              aria-pressed={category === item}
              onClick={() => setCategory(item)}
              key={item}
            >
              {item}
            </button>
          ))}
        </fieldset>
        <div className="use-case-library__meta">
          <p className="use-case-library__count" aria-live="polite">
            {visibleUseCases.length} {visibleUseCases.length === 1 ? "playbook" : "playbooks"}
          </p>
          {visibleUseCases.length > 0 && (
            <button
              type="button"
              className="use-case-library__motion"
              aria-label={motionLabel}
              title={motionLabel}
              onClick={() => setMotionPaused((paused) => !paused)}
            >
              <svg
                viewBox="0 0 20 20"
                width="16"
                height="16"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d={motionPaused ? "M7 4v12l9-6z" : "M6 4h2.5v12H6zm5.5 0H14v12h-2.5z"} />
              </svg>
            </button>
          )}
        </div>
        {visibleUseCases.length > 0 ? (
          <div
            className="use-case-grid"
            ref={gridRef}
            data-motion-paused={motionPaused || undefined}
          >
            {visibleUseCases.map((item) => (
              <UseCaseCard item={item} key={item.slug} />
            ))}
          </div>
        ) : (
          <div className="use-case-empty">
            <h3>No exact playbook yet.</h3>
            <p>Describe the work in the planner above and start from the closest safe pattern.</p>
          </div>
        )}
      </section>
    </>
  );
}
