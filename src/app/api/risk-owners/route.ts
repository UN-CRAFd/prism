import { NextRequest, NextResponse } from "next/server";
import { requireSession, guardProject } from "@/lib/authz";
import { badRequest } from "@/lib/http";
import { logger } from "@/lib/logger";
import { hasRiskOwnerCol, loadOwnerOptions } from "@/lib/risk-owner";

// Risk Owner dropdown options for a project: its lead organization + participating
// organizations (not implementing ones). `available` is false until
// db/add-risk-owner.sql has run, so the UI shows nothing about owners before then.
//   GET ?project_id=X
export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  const projectId = req.nextUrl.searchParams.get("project_id");
  if (!projectId) return badRequest("project_id required");
  const gate = await guardProject(session, projectId);
  if (gate) return gate;

  try {
    if (!(await hasRiskOwnerCol())) return NextResponse.json({ available: false, options: [] });
    return NextResponse.json({ available: true, options: await loadOwnerOptions(projectId) });
  } catch (err) {
    logger.error("GET /api/risk-owners error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
