import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

if (typeof window !== "undefined") {
  throw new Error("SECURITY: src/lib/supabase/server.ts is server-only and must never run in the browser.");
}

function cleanEnv(value: string | undefined): string {
  if (!value) return "";
  return value.trim().replace(/^["']|["']$/g, "").trim();
}

export function getSupabaseAuthConfig(): { url: string; anonKey: string } {
  return {
    url: cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, ""),
    anonKey: cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  };
}

export function getSupabaseAdminDbConfig(): { url: string; serviceKey: string } {
  return {
    url: cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, ""),
    serviceKey: cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY),
  };
}

/** Backwards-compatible config getter kept strictly server-only. */
export function getSupabaseConfig(): {
  url: string;
  anonKey: string;
  serviceKey: string;
} {
  const { url, anonKey } = getSupabaseAuthConfig();
  const { serviceKey } = getSupabaseAdminDbConfig();
  return { url, anonKey, serviceKey };
}

export function isSupabaseAuthConfigured(): boolean {
  const { url, anonKey } = getSupabaseAuthConfig();
  return Boolean(url && /^https?:\/\//i.test(url) && anonKey.length >= 16);
}

export function isSupabaseAdminDbConfigured(): boolean {
  const { url, serviceKey } = getSupabaseAdminDbConfig();
  return Boolean(url && /^https?:\/\//i.test(url) && serviceKey.length >= 16);
}

export function isSupabaseConfigured(): boolean {
  return isSupabaseAuthConfigured() && isSupabaseAdminDbConfigured();
}

export function isSecureRequest(req: Request): boolean {
  const fwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (fwdProto) return fwdProto === "https";
  return new URL(req.url).protocol === "https:";
}

export function getPublicOrigin(req: Request): string {
  const fwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = fwdHost || req.headers.get("host")?.trim();
  if (host) {
    const isLocal = host.startsWith("127.0.0.1") || host.startsWith("localhost");
    const proto = fwdProto || (isLocal ? "http" : "https");
    if (!isLocal || !process.env.VERCEL) return `${proto}://${host}`;
  }
  const configured = cleanEnv(process.env.NEXT_PUBLIC_APP_URL).replace(/\/+$/, "");
  if (configured && !/127\.0\.0\.1|localhost/i.test(configured)) {
    return configured;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return configured || new URL(req.url).origin;
}

export async function createSupabaseServerClient() {
  const { url, anonKey } = getSupabaseAuthConfig();
  if (!url || !/^https?:\/\//i.test(url) || anonKey.length < 16) return null;

  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    global: {
      headers: {
        apikey: anonKey,
      },
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(
        cookiesToSet: {
          name: string;
          value: string;
          options?: Record<string, unknown>;
        }[],
      ) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server component read-only cookies context
        }
      },
    },
  });
}

let cachedProviders: { value: { email: boolean; google: boolean }; expiresAt: number } | null = null;

/**
 * Inspect Supabase Auth /auth/v1/settings so the app never redirects users to a
 * disabled OAuth provider (avoids HTTP 400 "Unsupported provider: provider is not enabled").
 */
export async function getSupabaseAuthProviders(): Promise<{
  email: boolean;
  google: boolean;
}> {
  if (!isSupabaseAuthConfigured()) {
    return { email: true, google: false };
  }
  if (cachedProviders && Date.now() < cachedProviders.expiresAt) {
    return cachedProviders.value;
  }
  const { url, anonKey } = getSupabaseAuthConfig();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`${url}/auth/v1/settings`, {
      headers: { apikey: anonKey },
      cache: "no-store",
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) {
      return { email: true, google: false };
    }
    const data = (await res.json()) as {
      external?: { email?: boolean; google?: boolean };
    };
    const value = {
      email: data.external?.email !== false,
      google: Boolean(data.external?.google),
    };
    cachedProviders = { value, expiresAt: Date.now() + 60_000 };
    return value;
  } catch {
    return { email: true, google: false };
  }
}

/**
 * Privileged service-role Supabase client — strictly server-side only.
 * Every route calling this client MUST enforce explicit auth/ownership checks.
 */
export function createSupabaseAdminClient() {
  const { url, serviceKey } = getSupabaseAdminDbConfig();
  if (!url || !/^https?:\/\//i.test(url) || serviceKey.length < 16) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        apikey: serviceKey,
      },
    },
  });
}
