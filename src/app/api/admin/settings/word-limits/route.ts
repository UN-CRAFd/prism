import { NextRequest, NextResponse } from "next/server";
import { requireSession, requireAdmin } from "@/lib/authz";
import { getWordLimitOverrides, setWordLimits } from "@/lib/word-limits";
import { isReportVariant, type ReportVariant } from "@/lib/report-variant";
import { logger } from "@/lib/logger";

// Word limits per report variant (annual report / final report / project update;
// see lib/report-variant.ts). `?variant=` on GET, `variant` in the PUT body;
// both default to "annual", the main set.

function variantOf(v: unknown): ReportVariant | null {
  if (v === undefined || v === null || v === "") return "annual";
  return isReportVariant(v) ? v : null;
}

// GET — any logged-in session (partners need it for the editors' word counters).
// Returns the overrides that apply to the variant; the defaults live in lib/limits.ts.
export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const variant = variantOf(req.nextUrl.searchParams.get("variant"));
  if (!variant) return NextResponse.json({ error: "Unknown variant" }, { status: 400 });
  try {
    return NextResponse.json({ overrides: await getWordLimitOverrides(variant) });
  } catch (err) {
    logger.error("GET /api/admin/settings/word-limits error:", err);
    return NextResponse.json({ error: "Failed to load word limits" }, { status: 500 });
  }
}

// PUT — admin only. Body: { limits: { [limitKey]: number }, variant? }
export async function PUT(req: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const variant = variantOf(body.variant);
  if (!variant) return NextResponse.json({ error: "Unknown variant" }, { status: 400 });

  try {
    const result = await setWordLimits(body.limits, variant);
    if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ overrides: await getWordLimitOverrides(variant) });
  } catch (err) {
    logger.error("PUT /api/admin/settings/word-limits error:", err);
    return NextResponse.json({ error: "Failed to save word limits" }, { status: 500 });
  }
}
