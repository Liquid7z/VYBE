import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { createSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { UserProfile } from "@/lib/domain/types";

export const SESSION_COOKIE_NAME = "lc_session";

interface SessionPayload {
  uid: string;
  email: string;
  role: "user" | "admin";
  exp: number;
}

function getSecret(): string {
  return (
    process.env.LIQUID_CHROME_SESSION_SECRET ||
    "liquid-chrome-local-dev-secret-change-in-prod"
  );
}

function signPayload(data: SessionPayload): string {
  const json = JSON.stringify(data);
  const b64 = Buffer.from(json, "utf8").toString("base64url");
  const sig = createHmac("sha256", getSecret()).update(b64).digest("base64url");
  return `${b64}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [b64, sig] = token.split(".");
  if (!b64 || !sig) return null;
  const expected = createHmac("sha256", getSecret()).update(b64).digest("base64url");
  try {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as SessionPayload;
    if (!parsed?.uid || !parsed?.email || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createSessionCookieValue(user: Pick<UserProfile, "id" | "email" | "role">): string {
  return signPayload({
    uid: user.id,
    email: user.email,
    role: user.role,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  });
}

export async function getActiveSessionIdentity(): Promise<{
  uid: string;
  email: string;
  role: "user" | "admin";
} | null> {
  // Check local signed session cookie first (works seamlessly for local & OAuth flows)
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const local = verifySessionToken(raw);
  if (local) {
    return { uid: local.uid, email: local.email, role: local.role };
  }

  // Fallback to Supabase Auth session when configured
  if (isSupabaseConfigured()) {
    const sb = await createSupabaseServerClient();
    if (sb) {
      const {
        data: { user },
      } = await sb.auth.getUser();
      if (user?.email) {
        const adminEmail = process.env.ADMIN_EMAIL || "admin@liquidchrome.party";
        const role =
          user.app_metadata?.role === "admin" ||
          user.user_metadata?.role === "admin" ||
          user.email.toLowerCase() === adminEmail.toLowerCase()
            ? "admin"
            : "user";
        return { uid: user.id, email: user.email, role };
      }
    }
  }

  return null;
}

export function signPassToken(passId: string): string {
  const sig = createHmac("sha256", getSecret()).update(passId).digest("base64url").slice(0, 16);
  return `${passId}.${sig}`;
}
