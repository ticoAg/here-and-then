/**
 * Outbound rate limit toward Photon (public instance: about 1 request per second). A token bucket
 * per isolate: Workers isolates do not share memory, so this is a best-effort guard, not a global
 * limit. The KV cache is what keeps real traffic far below it.
 *
 * Tokens are reserved, not checked: a request that finds the bucket empty gets a wait time, and
 * later requests queue behind it. A wait longer than `maxWaitMs` is refused instead.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly perSecond: number,
    private readonly burst: number,
    private readonly maxWaitMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.tokens = burst;
    this.last = now();
  }

  /** Milliseconds to wait before the call may go out, or null when the wait would be too long. */
  reserve(): number | null {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.perSecond);
    this.last = t;
    this.tokens -= 1;
    if (this.tokens >= 0) return 0;
    const wait = Math.ceil((-this.tokens / this.perSecond) * 1000);
    if (wait > this.maxWaitMs) {
      this.tokens += 1;
      return null;
    }
    return wait;
  }
}

const buckets = new Map<number, TokenBucket>();

/** The isolate's bucket for a rate (calls per second). */
export function photonBucket(perSecond: number): TokenBucket {
  let bucket = buckets.get(perSecond);
  if (!bucket) {
    bucket = new TokenBucket(perSecond, Math.max(2, Math.ceil(perSecond)), 4000);
    buckets.set(perSecond, bucket);
  }
  return bucket;
}

export class RateLimited extends Error {
  constructor() {
    super('Outbound rate limit reached');
  }
}

/** Waits for a slot in `bucket`, or throws `RateLimited`. */
export async function takeSlot(bucket: TokenBucket): Promise<void> {
  const wait = bucket.reserve();
  if (wait === null) throw new RateLimited();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}
