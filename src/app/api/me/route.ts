import { NextRequest, NextResponse } from "next/server";
import { isUserCurator } from "@/lib/auth/curator-guard";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";

export async function GET() {
  const db = await getDb();
  const [identity, settings] = await Promise.all([
    getActiveSessionIdentity(),
    db.getAppSettings(),
  ]);

  if (!identity) {
    return NextResponse.json({ enabled: true, user: null, settings });
  }

  let profile = await db.getProfileById(identity.uid);
  if (!profile) {
    profile = await db.upsertProfile({
      id: identity.uid,
      email: identity.email,
      role: identity.role,
    });
  }

  if (profile.is_active === false) {
    const res = NextResponse.json({
      enabled: true,
      user: null,
      suspended: true,
      settings,
    });
    res.cookies.delete("lc_session");
    return res;
  }

  const [_, curator] = await Promise.all([
    db.touchProfileSeen(profile.id).catch(() => {}),
    profile.role === "admin" ? Promise.resolve(true) : isUserCurator(profile.id),
  ]);
  void _;

  return NextResponse.json({
    enabled: true,
    user: {
      ...profile,
      is_curator: curator,
      last_seen_at: new Date().toISOString(),
    },
    settings,
  });
}

export async function POST(req: NextRequest) {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await req.json()) as { use_case?: string; src?: string | null };
  const db = await getDb();
  const updated = await db.upsertProfile({
    id: identity.uid,
    email: identity.email,
    use_case: typeof body.use_case === "string" ? body.use_case : undefined,
    traffic_source: typeof body.src === "string" ? body.src : undefined,
  });
  return NextResponse.json({ ok: true, user: updated });
}
