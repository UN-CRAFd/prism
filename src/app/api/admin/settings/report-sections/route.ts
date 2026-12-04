import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authz";
import { getHiddenReportSections, setHiddenReportSectionsSetting } from "@/lib/section-settings";
import { logger } from "@/lib/logger";

// Which report sections are hidden for annual and for final reports.
// Admin-only. Body / response: { hidden: { annual?: string[], final?: string[] } }.

export async function GET() {
  const session = await requireAdmin();
  if (session instanceof NextResponse) return session;
  try {
    return NextResponse.json({ hidden: await getHiddenReportSections() });
  } catch (err) {
    logger.error("GET /api/admin/settings/report-sections error:", err);
    return NextResponse.json({ error: "Failed to load report sections" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const session = await requireAdmin();
  if (session instanceof NextResponse) return session;
  let body: { hidden?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body.hidden || typeof body.hidden !== "object" || Array.isArray(body.hidden)) {
    return NextResponse.json({ error: "`hidden` must be an object" }, { status: 400 });
  }
  try {
    return NextResponse.json({ hidden: await setHiddenReportSectionsSetting(body.hidden) });
  } catch (err) {
    logger.error("PUT /api/admin/settings/report-sections error:", err);
    return NextResponse.json({ error: "Failed to save report sections" }, { status: 500 });
  }
}
