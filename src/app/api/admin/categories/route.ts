import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";

const subtypeSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(1).max(60),
});

const categorySchema = z.object({
  id: z.string().min(1).max(40).optional(),
  label: z.string().min(1).max(80),
  description: z.string().max(240).optional().default(""),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .default("#c4b5fd"),
  subtypes: z.array(subtypeSchema).min(1).max(20),
  is_active: z.boolean().optional().default(true),
  is_new: z.boolean().optional().default(false),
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
  const categories = await db.listCategories(true);
  return NextResponse.json({ categories });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = categorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid category payload" },
        { status: 400 },
      );
    }

    const db = await getDb();
    const rawId = parsed.data.id?.trim() || parsed.data.label;
    const cleanId = slugifyId(rawId);
    if (!cleanId) {
      return NextResponse.json({ error: "Category ID could not be generated" }, { status: 400 });
    }

    const cleanSubtypes = parsed.data.subtypes.map((s) => ({
      id: slugifyId(s.id || s.label) || "party",
      label: s.label.trim(),
    }));

    const category = await db.upsertCategory({
      id: cleanId,
      label: parsed.data.label.trim(),
      description: parsed.data.description,
      accent: parsed.data.accent,
      subtypes: cleanSubtypes,
      is_active: parsed.data.is_active,
      is_new: parsed.data.is_new,
      sort_order: parsed.data.sort_order,
    });

    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "upsert_category",
      target_type: "category",
      target_id: category.id,
      details: { label: category.label, subtypes: cleanSubtypes.map((s) => s.id) },
    });

    return NextResponse.json({ ok: true, category });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save category" },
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
      description?: string;
      accent?: string;
      subtypes?: { id: string; label: string }[];
      is_active?: boolean;
      is_new?: boolean;
      sort_order?: number;
      move?: "up" | "down";
    };
    if (!body.id) {
      return NextResponse.json({ error: "Category id is required" }, { status: 400 });
    }

    const db = await getDb();
    const allCats = await db.listCategories(true);
    const idx = allCats.findIndex((c) => c.id === body.id);
    if (idx < 0) {
      return NextResponse.json({ error: "Category not found" }, { status: 404 });
    }
    const existing = allCats[idx];

    if (body.move === "up" || body.move === "down") {
      const swapIdx = body.move === "up" ? idx - 1 : idx + 1;
      if (swapIdx >= 0 && swapIdx < allCats.length) {
        const reordered = [...allCats];
        const [moved] = reordered.splice(idx, 1);
        reordered.splice(swapIdx, 0, moved);
        for (let i = 0; i < reordered.length; i++) {
          const nextOrder = (i + 1) * 10;
          if (reordered[i].sort_order !== nextOrder) {
            await db.upsertCategory({ ...reordered[i], sort_order: nextOrder });
          }
        }
      }
      const updatedList = await db.listCategories(true);
      return NextResponse.json({ ok: true, categories: updatedList });
    }

    const category = await db.upsertCategory({
      id: existing.id,
      label: body.label?.trim() || existing.label,
      description: body.description !== undefined ? body.description : existing.description,
      accent: body.accent || existing.accent,
      subtypes: body.subtypes?.length
        ? body.subtypes.map((s) => ({
            id: slugifyId(s.id || s.label) || "party",
            label: s.label.trim(),
          }))
        : existing.subtypes,
      is_active: body.is_active !== undefined ? body.is_active : existing.is_active,
      is_new: body.is_new !== undefined ? body.is_new : existing.is_new,
      sort_order: body.sort_order !== undefined ? body.sort_order : existing.sort_order,
    });

    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "update_category",
      target_type: "category",
      target_id: category.id,
      details: { is_active: category.is_active, label: category.label },
    });

    return NextResponse.json({ ok: true, category });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update category" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Category id is required" }, { status: 400 });
  }

  const db = await getDb();
  const ok = await db.deleteCategory(id);
  if (ok) {
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "delete_category",
      target_type: "category",
      target_id: id,
    });
  }
  return NextResponse.json({ ok });
}
