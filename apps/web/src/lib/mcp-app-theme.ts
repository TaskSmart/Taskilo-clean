import { useEffect, useState } from "react";
export function useAppTheme(): "light" | "dark" {
  const read = () =>
    document.documentElement.dataset.theme === "dark" ? ("dark" as const) : ("light" as const);
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}
export { useMedia } from "./use-media";
