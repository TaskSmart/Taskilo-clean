import { AccountImportError } from "./account-import-archive.js";

/** Counts decoded UTF-8 bytes before joining or parsing each JSON record. */
export class AccountImportLines {
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });
  private parts: string[] = [];
  private bytes = 0;
  constructor(
    private readonly limit: number,
    private readonly line: (value: string) => Promise<void>,
  ) {}

  private append(part: string) {
    this.bytes += Buffer.byteLength(part, "utf8");
    if (this.bytes > this.limit) throw new AccountImportError("The export is too large.", 413);
    this.parts.push(part);
  }

  private take(): string {
    const value = this.parts.join("");
    this.parts = [];
    this.bytes = 0;
    return value;
  }

  private decode(chunk?: Uint8Array): string {
    try {
      return chunk ? this.decoder.decode(chunk, { stream: true }) : this.decoder.decode();
    } catch {
      throw new AccountImportError("The export contains invalid UTF-8 records.");
    }
  }

  async write(chunk: Uint8Array): Promise<void> {
    const text = this.decode(chunk);
    let start = 0;
    for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", start)) {
      this.append(text.slice(start, end));
      await this.line(this.take());
      start = end + 1;
    }
    this.append(text.slice(start));
  }

  async finish(): Promise<void> {
    this.append(this.decode());
    const tail = this.take();
    if (tail) await this.line(tail);
  }
}
