import { Trans } from "@lingui/react/macro";
import { MarkdownPageLinksProvider } from "@rakazo/chat-ui/web";
import { Link, useLocation } from "react-router-dom";
import { PagesList } from "../components/pages/PagesList";
import { PageViewHost } from "../components/pages/PageViewHost";
import { PagesProvider, usePagesForChat } from "../lib/pages/pages";
import { selectedSpaceId } from "../lib/query/rpc";
import { ShellPage } from "./Shell";

/** Each chat owns its page's composer, focus and reply state. */
export function PagesChat() {
  const location = useLocation();
  return <PagesChatScope key={`${selectedSpaceId() ?? ""}:${location.pathname}`} />;
}
function PagesChatScope() {
  const pages = usePagesForChat();
  return (
    <PagesProvider value={pages}>
      <MarkdownPageLinksProvider value={pages.open}>
        <ShellPage />
        <PageViewHost />
      </MarkdownPageLinksProvider>
    </PagesProvider>
  );
}
export function PagesPage() {
  const pages = usePagesForChat();
  return (
    <PagesProvider value={pages}>
      <main className="mx-auto flex h-dvh max-w-4xl flex-col gap-4 overflow-auto p-4 md:p-8">
        <Link className="text-muted-foreground" to="/app">
          <Trans>Back</Trans>
        </Link>
        <h1 className="text-heading3">
          <Trans>Pages</Trans>
        </h1>
        <PagesList />
      </main>
      <PageViewHost reply={false} />
    </PagesProvider>
  );
}
