import { NextResponse } from "next/server";

if (typeof window !== "undefined") {
  throw new Error("SECURITY: src/lib/security/rate-limit.ts is server-only.");
}

interface BucketEntry {
  timestamps: number[];
}

const buckets = new Map<string, BucketEntry>();
const MAX_BUCKETS = 10_000;

export function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]?.trim() || "unknown";
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  return "unknown";
}

/**
 * Lightweight per-instance sliding-window rate limiter.
 * Note: In multi-instance serverless deployments, pair with Redis/Upstash for
 * global cross-region enforcement.
 */
export function checkRateLimit(input: {
  key: string;
  limit: number;
  windowMs: number;
  nowMs?: number;
}): { ok: boolean; remaining: number; retryAfterSec: number } {
  const now = input.nowMs ?? Date.now();
  const cutoff = now - input.windowMs;

  if (buckets.size > MAX_BUCKETS) {
    for (const [k, v] of buckets.entries()) {
      const kept = v.timestamps.filter((t) => t > cutoff);
      if (kept.length === 0) buckets.delete(k);
      else v.timestamps = kept;
    }
  }

  let entry = buckets.get(input.key);
  if (!entry) {
    entry = { timestamps: [] };
    buckets.set(input.key, entry);
  }
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

  if (entry.timestamps.length >= input.limit) {
    const oldest = entry.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + input.windowMs - now) / 1000));
    return { ok: false, remaining: 0, retryAfterSec };
  }

  entry.timestamps.push(now);
  return {
    ok: true,
    remaining: Math.max(0, input.limit - entry.timestamps.length),
    retryAfterSec: 0,
  };
}

export function rateLimitResponse(retryAfterSec: number): NextResponse {
  return NextResponse.json(
    { error: "Too many requests. Please slow down and try again." },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSec) },
    },
  );
}

/**
 * Enforces an explicit byte ceiling on incoming JSON request bodies to mitigate
 * oversized-payload abuse before JSON parsing.
 */
export async function readJsonWithLimit<T = unknown>(
  req: Request,
  maxBytes = 64 * 1024,
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const contentLen = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Request body too large" }, { status: 413 }),
    };
  }
  try {
    const text = await req.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Request body too large" }, { status: 413 }),
      };
    }
    const parsed = JSON.parse(text) as T;
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 }),
    };
  }
}

export function resetRateLimitsForTest(): void {
  buckets.clear();
}
