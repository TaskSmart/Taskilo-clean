import { renderToString } from "react-dom/server";

import { describe, expect, it } from "vitest";

import { ActiveBotGlyph, CollaborationMarker } from "./CollaborationMarker";

describe("collaboration transcript markers", () => {
  it("keeps the whole translated label when it omits the peer name", () => {
    const html = renderToString(
      <CollaborationMarker
        peerName="Research"
        color="#14B8A6"
        identity="research"
        label="Message received"
        onClick={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Message received"');
    expect(html).toContain('class="whitespace-pre-wrap">Message received</span>');
    expect(html).toContain("rakazo-organic-avatar");
    expect(html).not.toContain("truncate font-medium");
  });

  it("shows a steady mascot with the active run status", () => {
    const html = renderToString(
      <ActiveBotGlyph
        bots={[{ botId: "research", color: "companion:forti", status: "running" }]}
        label="Research is working"
      />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('data-companion="forti"');
    expect(html).toContain("taskilo-companion-character");
    expect(html).toContain('data-state="working"');
    expect(html).not.toContain("taskilo-companion-writing");
    expect(html).toContain('<span class="text-shimmer">Research is working</span>');
  });

  it("shows a centred peer event with its avatar and full label", () => {
    const html = renderToString(
      <CollaborationMarker
        peerName="Research"
        color="#14B8A6"
        identity="research"
        label="Message from Research"
        onClick={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="peer-receipt-chip"');
    expect(html).toContain('aria-label="Message from Research"');
    expect(html).toContain('class="flex min-w-0 max-w-full justify-center"');
    expect(html).toContain('class="inline-flex max-w-full');
    expect(html).toContain("truncate font-medium");
    expect(html).toContain("rakazo-organic-avatar");
    expect(html).toContain("Message from Research");
    expect(html).not.toContain("{peer}");
    expect(html).not.toContain("peer-replies-toggle");
  });

  it("animates the active bot glyph from its run status", () => {
    const html = renderToString(
      <ActiveBotGlyph
        bots={[{ botId: "research", color: "#14B8A6", status: "running" }]}
        label="Searching the web: injury news"
      />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('data-working="true"');
    expect(html).toContain("rakazo-mascot-avatar-body-working");
    expect(html).toContain('<span class="text-shimmer">Searching the web: injury news</span>');
  });
});
