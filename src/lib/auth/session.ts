import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { createSupabaseServerClient, isSupabaseAuthConfigured } from "@/lib/supabase/server";
import type { UserProfile } from "@/lib/domain/types";

if (typeof window !== "undefined") {
  throw new Error("SECURITY: src/lib/auth/session.ts is server-only and must never run in the browser.");
}

export const SESSION_COOKIE_NAME = "lc_session";
const MIN_SECRET_LEN = 24;
const DEFAULT_DEV_EPHEMERAL_SECRET = randomBytes(32).toString("hex");
const CURRENT_SESSION_VERSION = Number(process.env.LIQUID_CHROME_SESSION_VERSION || "1") || 1;
const MAX_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface SessionPayload {
  uid: string;
  email: string;
  role: "user" | "admin";
  sv: number; // Session version for rotation/invalidation
  iat: number;
  exp: number;
}

/**
 * Returns the HMAC session secret.
 * - Production: FAILS CLOSED if LIQUID_CHROME_SESSION_SECRET is missing or weak (<24 chars).
 * - Local dev: Uses a cryptographically random ephemeral secret per process if unset
 *   (NEVER a hardcoded predictable string).
 */
function getSecret(): string {
  const configured = (process.env.LIQUID_CHROME_SESSION_SECRET || "").trim();
  if (configured.length >= MIN_SECRET_LEN) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SECURITY: LIQUID_CHROME_SESSION_SECRET must be set to a cryptographically strong value (>=24 chars) in production.",
    );
  }
  return DEFAULT_DEV_EPHEMERAL_SECRET;
}

function getSecretOrNull(): string | null {
  try {
    return getSecret();
  } catch {
    return null;
  }
}

function signPayload(data: SessionPayload): string {
  const json = JSON.stringify(data);
  const b64 = Buffer.from(json, "utf8").toString("base64url");
  const sig = createHmac("sha256", getSecret()).update(b64).digest("base64url");
  return `${b64}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [b64, sig] = parts;
  if (!b64 || !sig || b64.length > 2048 || sig.length > 128) return null;

  const secret = getSecretOrNull();
  if (!secret) return null; // Fail closed when production secret is absent/weak

  const expected = createHmac("sha256", secret).update(b64).digest("base64url");
  try {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as Partial<SessionPayload>;
    if (
      !parsed ||
      typeof parsed.uid !== "string" ||
      parsed.uid.trim().length < 2 ||
      typeof parsed.email !== "string" ||
      !parsed.email.includes("@") ||
      (parsed.role !== "user" && parsed.role !== "admin") ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp)
    ) {
      return null;
    }

    const now = Date.now();
    if (now > parsed.exp) return null;
    if (parsed.exp - (parsed.iat ?? now) > MAX_SESSION_TTL_MS + 60_000) return null;

    // Enforce session version rotation (invalidates older tokens when version bumps)
    const tokenSv = typeof parsed.sv === "number" ? parsed.sv : 1;
    if (tokenSv < CURRENT_SESSION_VERSION) return null;

    return {
      uid: parsed.uid,
      email: parsed.email,
      role: parsed.role,
      sv: tokenSv,
      iat: typeof parsed.iat === "number" ? parsed.iat : now,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function createSessionCookieValue(user: Pick<UserProfile, "id" | "email" | "role">): string {
  const now = Date.now();
  return signPayload({
    uid: user.id,
    email: user.email,
    role: user.role === "admin" ? "admin" : "user",
    sv: CURRENT_SESSION_VERSION,
    iat: now,
    exp: now + MAX_SESSION_TTL_MS,
  });
}

export function getActiveSessionVersion(): number {
  return CURRENT_SESSION_VERSION;
}

export async function getActiveSessionIdentity(): Promise<{
  uid: string;
  email: string;
  role: "user" | "admin";
} | null> {
  // 1. Verified signed HTTP-only session cookie
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const local = verifySessionToken(raw);
  if (local) {
    return { uid: local.uid, email: local.email, role: local.role };
  }

  // 2. Fallback to verified Supabase Auth session.
  //    SECURITY: NEVER trust user-editable `user_metadata` for admin privileges!
  //    Only server-controlled `app_metadata.role` is inspected here, and admin routes
  //    further verify against the authoritative active DB profile in `requireAdmin()`.
  if (isSupabaseAuthConfigured()) {
    const sb = await createSupabaseServerClient();
    if (sb) {
      const {
        data: { user },
      } = await sb.auth.getUser();
      if (user?.email) {
        const isServerAdmin = user.app_metadata?.role === "admin";
        return {
          uid: user.id,
          email: user.email,
          role: isServerAdmin ? "admin" : "user",
        };
      }
    }
  }

  return null;
}

export function signPassToken(passId: string): string {
  const sig = createHmac("sha256", getSecret()).update(passId).digest("base64url").slice(0, 16);
  return `${passId}.${sig}`;
}
