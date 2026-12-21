import katex from "katex";
import { useLayoutEffect, useRef } from "react";

export default function MathExpression({ source, display }: { source: string; display: boolean }) {
  const target = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = target.current;
    if (!element) return;
    if (source.length <= 8_192) {
      try {
        katex.render(source, element, {
          displayMode: display,
          output: "mathml",
          trust: false,
          maxExpand: 100,
          maxSize: 20,
        });
        return;
      } catch {
        // An incomplete or unsupported equation is still readable as text.
      }
    }
    element.textContent = source;
  }, [source, display]);
  return <span ref={target} className="rk-chat-markdown-math-source" />;
}
