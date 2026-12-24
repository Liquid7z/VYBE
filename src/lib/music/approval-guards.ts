/**
 * Pure approval, version-detection, and normalization helpers shared by both
 * client-safe/testable recommendation pipelines and server-side Discover routes.
 * Zero Next.js or Supabase imports.
 */

export function isTrackApprovedForPublic(
  songId: string,
  profiles: Record<string, { approval_status?: string | null; official_verified?: boolean | null }>,
): boolean {
  const meta = profiles[songId];
  if (!meta) return true;
  if (meta.official_verified === false) return false;
  const st = (meta.approval_status ?? "").toLowerCase();
  if (st === "pending" || st === "rejected" || st === "needs_review") return false;
  return true;
}

export function normMeta(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectAltVersion(title: string): { isAlt: boolean; note: string | null } {
  const m = (title || "").match(
    /\b(remix|rework|unplugged|acoustic|live|extended\s*mix|radio\s*edit|remaster(?:ed)?|vip)\b/i,
  );
  if (!m) return { isAlt: false, note: null };
  return { isAlt: true, note: m[1] };
}
