import { ChatMarkdown } from "@rakazo/chat-ui/web";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles.css";

const diagram = "```mermaid\ngraph LR; A[Clone]-->B[Test]-->C[Review]\n```";
document.documentElement.dataset.theme = "dark";
function Fixture() {
  const [state, setState] = useState({ markdown: diagram, streaming: false });
  useEffect(() => {
    const update = (event: Event) => setState((event as CustomEvent<typeof state>).detail);
    window.addEventListener("diagram-update", update);
    return () => window.removeEventListener("diagram-update", update);
  }, []);
  return (
    <main style={{ maxWidth: 600, padding: 24 }}>
      <ChatMarkdown streaming={state.streaming}>{state.markdown}</ChatMarkdown>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
