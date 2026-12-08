import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authz";
import { logger } from "@/lib/logger";
import {
  ORG_NAME_MAX, addImplementingOrganization, computeOrgSuggestions, currentOrgValues, dismissOrgSuggestion, normOrg, renameOrgRows,
} from "@/lib/org-suggestions";

// Admin-only review of new organization names (see lib/org-suggestions.ts).
//   GET                                   → { suggestions: [{ key, name, variants, usages }] }
//   POST { action: "add", original, name } → add `name` (possibly corrected) to the list;
//                                            if it differs from what the rows stored, update
//                                            those rows to it, in one transaction
//   POST { action: "match", original, name } → "Same as…": update those rows to the existing list
//                                            entry `name` (exact); the list is not changed
//   POST { action: "dismiss", original }   → hide the suggestion; rows are not changed

export async function GET() {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  try {
    return NextResponse.json({ suggestions: await computeOrgSuggestions() });
  } catch (err) {
    logger.error("GET /api/admin/org-suggestions error:", err);
    return NextResponse.json({ error: "Failed to load suggestions" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const body = (await request.json().catch(() => null)) as { action?: unknown; original?: unknown; name?: unknown } | null;
  const original = typeof body?.original === "string" ? body.original.trim() : "";
  if (!original) return NextResponse.json({ error: "original is required" }, { status: 400 });

  try {
    if (body?.action === "dismiss") {
      await dismissOrgSuggestion(original);
      return NextResponse.json({ ok: true });
    }
    if (body?.action === "match") {
      // "Same as…": point the rows at an existing list entry; the list itself is not changed.
      const target = typeof body.name === "string" ? body.name : "";
      if (!(await currentOrgValues()).includes(target)) {
        return NextResponse.json({ error: "Choose an entry from the list" }, { status: 400 });
      }
      const suggestion = (await computeOrgSuggestions()).find((s) => s.key === normOrg(original));
      await renameOrgRows(suggestion?.variants ?? [original], target);
      return NextResponse.json({ ok: true, value: target });
    }
    if (body?.action !== "add") return NextResponse.json({ error: "Unknown action" }, { status: 400 });

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return NextResponse.json({ error: "Please enter a name" }, { status: 400 });
    if (name.length > ORG_NAME_MAX) {
      return NextResponse.json({ error: `Name must be ${ORG_NAME_MAX} characters or fewer` }, { status: 400 });
    }

    // Use the suggestion as computed now (its exact stored spellings), never client-supplied ones.
    const suggestion = (await computeOrgSuggestions()).find((s) => s.key === normOrg(original));
    const variants = suggestion?.variants ?? [original];

    // The list's own spelling wins if the name is already there (case-insensitive).
    const value = await addImplementingOrganization(name);

    // Corrected spelling: rewrite every row that stored the original, all or nothing.
    await renameOrgRows(variants, value);

    return NextResponse.json({ ok: true, value });
  } catch (err) {
    logger.error("POST /api/admin/org-suggestions error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
