import { describe, expect, it } from "vitest";
import { readBoundedText } from "./connector-http.js";

describe("readBoundedText", () => {
  it("releases the reader after reading the full response", async () => {
    const response = new Response("hello");

    await expect(readBoundedText(response, 5)).resolves.toEqual({
      text: "hello",
      truncated: false,
    });
    expect(response.body?.locked).toBe(false);
  });

  it("releases the reader after cancelling a truncated response", async () => {
    const response = new Response("héllo");

    await expect(readBoundedText(response, 2)).resolves.toEqual({
      text: "h",
      truncated: true,
    });
    expect(response.body?.locked).toBe(false);
  });

  it("releases the reader and preserves the response read error", async () => {
    const failure = new Error("stream interrupted");
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(failure);
      },
    });

    await expect(readBoundedText(new Response(body), 10)).rejects.toBe(failure);
    expect(body.locked).toBe(false);
  });
});
