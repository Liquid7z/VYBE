import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

const optionSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(1).max(60),
  hint: z.string().max(180).optional().default(""),
  time: z.enum(["bangers", "warmup", "peak", "winddown"]).default("peak"),
  languages: z.array(z.string()).default(["hindi", "punjabi"]),
  subtypes: z.array(z.string()).optional(),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .default("#c4b5fd"),
  target: z.number().min(1).max(10).optional(),
  share: z.number().min(0).max(1).optional(),
  tags: z.array(z.string()).optional(),
});

const modeSchema = z.object({
  id: z.string().min(1).max(40).optional(),
  label: z.string().min(1).max(60),
  kind: z.enum(["ai", "preset", "occasion", "link"]).default("preset"),
  description: z.string().max(240).optional().default(""),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .default("#c4b5fd"),
  href: z.string().max(160).nullable().optional(),
  ai_presets: z.array(z.string().max(200)).max(20).optional().default([]),
  options: z.array(optionSchema).max(30).optional().default([]),
  is_active: z.boolean().optional().default(true),
  sort_order: z.number().int().min(0).max(9999).optional(),
});

function slugifyId(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const modes = await db.listPartyModes(true);
  return NextResponse.json({ modes });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = modeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid party mode payload" },
        { status: 400 },
      );
    }

    const db = await getDb();
    const cleanId = slugifyId(parsed.data.id?.trim() || parsed.data.label);
    if (!cleanId) {
      return NextResponse.json({ error: "Mode ID could not be generated" }, { status: 400 });
    }

    const cleanOptions = parsed.data.options.map((o) => ({
      ...o,
      id: slugifyId(o.id || o.label) || "option",
      label: o.label.trim(),
      hint: o.hint.trim(),
      languages: o.languages.filter(Boolean).length ? o.languages.filter(Boolean) : ["hindi", "punjabi"],
    }));

    const mode = await db.upsertPartyMode({
      id: cleanId,
      label: parsed.data.label.trim(),
      kind: parsed.data.kind,
      description: parsed.data.description,
      accent: parsed.data.accent,
      href: parsed.data.href ?? null,
      ai_presets: parsed.data.ai_presets.map((s) => s.trim()).filter(Boolean),
      options: cleanOptions,
      is_active: parsed.data.is_active,
      sort_order: parsed.data.sort_order,
    });

    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "upsert_party_mode",
      target_type: "party_mode",
      target_id: mode.id,
      details: { label: mode.label, kind: mode.kind, options_count: mode.options.length },
    });

    return NextResponse.json({ ok: true, mode });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save party mode" },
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
      is_active?: boolean;
      label?: string;
      sort_order?: number;
      move?: "up" | "down";
    };
    if (!body.id) {
      return NextResponse.json({ error: "Mode id is required" }, { status: 400 });
    }

    const db = await getDb();
    const all = await db.listPartyModes(true);
    const idx = all.findIndex((m) => m.id === body.id);
    if (idx === -1) {
      return NextResponse.json({ error: "Party mode not found" }, { status: 404 });
    }

    if (body.move) {
      const targetIdx = body.move === "up" ? idx - 1 : idx + 1;
      if (targetIdx >= 0 && targetIdx < all.length) {
        const reordered = [...all];
        const [moved] = reordered.splice(idx, 1);
        reordered.splice(targetIdx, 0, moved);
        for (let i = 0; i < reordered.length; i++) {
          const nextOrder = (i + 1) * 10;
          if (reordered[i].sort_order !== nextOrder) {
            await db.upsertPartyMode({
              ...reordered[i],
              sort_order: nextOrder,
            });
          }
        }
        await db.logAdminAudit({
          admin_email: auth.admin.email,
          action: "reorder_party_mode",
          target_type: "party_mode",
          target_id: body.id,
          details: { move: body.move, from: idx, to: targetIdx },
        });
      }
      const modes = await db.listPartyModes(true);
      return NextResponse.json({ ok: true, modes });
    }

    const existing = all[idx];
    const mode = await db.upsertPartyMode({
      ...existing,
      label: body.label?.trim() || existing.label,
      is_active: body.is_active !== undefined ? body.is_active : existing.is_active,
      sort_order: body.sort_order !== undefined ? body.sort_order : existing.sort_order,
    });

    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "update_party_mode",
      target_type: "party_mode",
      target_id: mode.id,
      details: { is_active: mode.is_active, label: mode.label },
    });

    return NextResponse.json({ ok: true, mode });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update party mode" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Mode id is required" }, { status: 400 });
  }

  const db = await getDb();
  const ok = await db.deletePartyMode(id);
  if (ok) {
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "delete_party_mode",
      target_type: "party_mode",
      target_id: id,
    });
  }
  return NextResponse.json({ ok });
}
