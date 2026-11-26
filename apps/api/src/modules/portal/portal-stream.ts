import { pipeline } from 'node:stream/promises';
import type { Response } from 'express';
import { ApiError } from '../../common/api-error';
import { RangeNotSatisfiableError, type StoredObject } from '../../common/storage/object-storage';

/** Per-user cap on simultaneously open file streams (in-memory, per process; protects the API from stream hoarding). */
export class ConcurrencyLimiter {
  private readonly active = new Map<string, number>();
  constructor(private readonly max: number) {}
  /** Returns a one-shot release function; throws 429 when the user is at the cap. */
  acquire(key: string): () => void {
    const n = this.active.get(key) ?? 0;
    if (n >= this.max) throw new ApiError(429, 'RATE_LIMITED', 'Too many concurrent file streams');
    this.active.set(key, n + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.active.get(key) ?? 1) - 1;
      if (left <= 0) this.active.delete(key); else this.active.set(key, left);
    };
  }
}

/**
 * Writes the object with an explicit status (206 for a partial read) straight on the raw response: `@Res()` without
 * passthrough, so Nest cannot overwrite the status. `pipeline` destroys the source when the client goes away.
 * Resolves when the transfer ends (or the client disconnects); only throws before any byte was sent.
 */
export async function sendStoredObject(res: Response, out: StoredObject & { mime: string; disposition: string }): Promise<void> {
  res.setHeader('Content-Type', out.mime);
  res.setHeader('Content-Disposition', out.disposition);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Accept-Ranges', 'bytes');
  if (out.contentRange) res.setHeader('Content-Range', out.contentRange);
  if (out.size != null) res.setHeader('Content-Length', String(out.size));
  res.status(out.contentRange ? 206 : 200);
  try {
    await pipeline(out.stream, res);
  } catch (error) {
    // Client abort / premature close / storage error mid-body: pipeline already destroyed both ends.
    if (!res.headersSent) throw error;
  }
}

export function sendRangeNotSatisfiable(res: Response, error: RangeNotSatisfiableError): void {
  res.setHeader('Content-Range', `bytes */${error.size ?? '*'}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(416).end();
}
