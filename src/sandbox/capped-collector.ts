/**
 * Collects output up to a byte cap and discards the rest.
 * Strings count by UTF-8 bytes.
 */

function toBuffer(chunk: Buffer | string): Buffer {
  return typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
}

/** Length of an incomplete UTF-8 sequence at the end of buf (0 if none). */
function incompleteTailLength(buf: Buffer): number {
  const limit = Math.min(3, buf.length);
  for (let back = 1; back <= limit; back++) {
    const b = buf[buf.length - back];
    if ((b & 0xc0) === 0x80) continue; // continuation byte, keep looking for lead
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    return need > back ? back : 0;
  }
  return 0;
}

export class CappedCollector {
  private readonly chunks: Buffer[] = [];
  private retained = 0;
  private wasTruncated = false;
  private readonly cap: number;

  constructor(cap: number) {
    this.cap = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0;
  }

  push(chunk: Buffer | string): void {
    const buf = toBuffer(chunk);
    const room = this.cap - this.retained;
    if (buf.length > room) this.wasTruncated = true;
    if (room <= 0) return;
    const part = buf.length > room ? buf.subarray(0, room) : buf;
    this.chunks.push(Buffer.from(part));
    this.retained += part.length;
  }

  toString(): string {
    const all = Buffer.concat(this.chunks);
    const trim = this.wasTruncated ? incompleteTailLength(all) : 0;
    return all.subarray(0, all.length - trim).toString("utf8");
  }

  get bytes(): number {
    return this.retained;
  }

  get truncated(): boolean {
    return this.wasTruncated;
  }
}
