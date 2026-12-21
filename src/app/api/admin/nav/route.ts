import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { readAllNavItems, writeAllNavItems } from "@/lib/db/nav-store";
import { getDb } from "@/lib/db/repository";
import { SEED_NAV_ITEMS } from "@/lib/db/seed-nav";
import type { NavItemRecord } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

function slugifyId(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

const navSchema = z.object({
  id: z.string().min(1).max(40).optional(),
  label: z.string().min(1).max(48),
  href: z.string().min(1).max(240),
  icon: z.string().max(8).optional().default(""),
  kind: z.enum(["discover", "link"]).optional().default("link"),
  is_active: z.boolean().optional().default(true),
  sort_order: z.number().int().min(0).max(9999).optional(),
});

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const items = await readAllNavItems();
  return NextResponse.json({ items });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json()) as { restoreDefaults?: boolean } & Record<string, unknown>;
    if (body.restoreDefaults) {
      const items = await writeAllNavItems(SEED_NAV_ITEMS.map((x) => ({ ...x })));
      return NextResponse.json({ ok: true, items });
    }

    const parsed = navSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid navigation item" },
        { status: 400 },
      );
    }

    const current = await readAllNavItems();
    const id = slugifyId(parsed.data.id || parsed.data.label) || `nav-${Date.now()}`;
    const maxSort = current.reduce((m, x) => Math.max(m, x.sort_order), 0);

    const record: NavItemRecord = {
      id,
      label: parsed.data.label.trim(),
      href: parsed.data.kind === "discover" ? "#discover" : parsed.data.href.trim(),
      icon: parsed.data.icon.trim(),
      kind: parsed.data.kind,
      is_active: parsed.data.is_active,
      sort_order: parsed.data.sort_order ?? maxSort + 10,
    };

    const idx = current.findIndex((x) => x.id === id);
    const next = [...current];
    if (idx >= 0) next[idx] = { ...next[idx], ...record };
    else next.push(record);

    const saved = await writeAllNavItems(next);
    const db = await getDb();
    await db
      .logAdminAudit({
        admin_email: auth.admin.email,
        action: idx >= 0 ? "update_nav_item" : "create_nav_item",
        target_type: "nav_item",
        target_id: id,
        details: { label: record.label, href: record.href, is_active: record.is_active },
      })
      .catch(() => {});

    return NextResponse.json({ ok: true, item: record, items: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save nav item" },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json()) as {
      id?: string;
      label?: string;
      href?: string;
      icon?: string;
      kind?: "discover" | "link";
      is_active?: boolean;
      sort_order?: number;
      move?: "up" | "down";
    };
    if (!body.id) {
      return NextResponse.json({ error: "Nav item id is required" }, { status: 400 });
    }

    const current = await readAllNavItems();
    const idx = current.findIndex((x) => x.id === body.id);
    if (idx < 0) {
      return NextResponse.json({ error: "Nav item not found" }, { status: 404 });
    }

    let next = [...current];
    if (body.move === "up" || body.move === "down") {
      const swapIdx = body.move === "up" ? idx - 1 : idx + 1;
      if (swapIdx >= 0 && swapIdx < next.length) {
        const [moved] = next.splice(idx, 1);
        next.splice(swapIdx, 0, moved);
        next = next.map((item, i) => ({ ...item, sort_order: (i + 1) * 10 }));
      }
    } else {
      const existing = next[idx];
      const nextKind = body.kind ?? existing.kind;
      next[idx] = {
        ...existing,
        label: body.label?.trim() || existing.label,
        href: nextKind === "discover" ? "#discover" : body.href?.trim() || existing.href,
        icon: body.icon !== undefined ? body.icon.trim() : existing.icon,
        kind: nextKind,
        is_active: body.is_active !== undefined ? body.is_active : existing.is_active,
        sort_order: body.sort_order !== undefined ? body.sort_order : existing.sort_order,
      };
    }

    const saved = await writeAllNavItems(next);
    const db = await getDb();
    await db
      .logAdminAudit({
        admin_email: auth.admin.email,
        action: "update_nav_item",
        target_type: "nav_item",
        target_id: body.id,
        details: { is_active: body.is_active, move: body.move },
      })
      .catch(() => {});

    return NextResponse.json({ ok: true, items: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update nav item" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Nav item id is required" }, { status: 400 });
  }

  const current = await readAllNavItems();
  const next = current.filter((x) => x.id !== id);
  const saved = await writeAllNavItems(next);

  const db = await getDb();
  await db
    .logAdminAudit({
      admin_email: auth.admin.email,
      action: "delete_nav_item",
      target_type: "nav_item",
      target_id: id,
    })
    .catch(() => {});

  return NextResponse.json({ ok: true, items: saved });
}
