import { lazy, Suspense } from "react";

const MathExpression = lazy(() => import("./math-expression.web"));

export function MarkdownEquation({
  source,
  display = false,
}: {
  source: string;
  display?: boolean;
}) {
  const fallback = <span className="rk-chat-markdown-math-source">{source}</span>;
  const expression = (
    <Suspense fallback={fallback}>
      <MathExpression source={source} display={display} />
    </Suspense>
  );
  return display ? <div className="rk-chat-markdown-equation">{expression}</div> : expression;
}
