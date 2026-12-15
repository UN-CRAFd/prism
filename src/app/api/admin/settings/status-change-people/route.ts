import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authz";
import { addStatusChangePerson, getStatusChangePeople } from "@/lib/status-change-people";
import { isValidEmail } from "@/lib/status-change-person";
import { logger } from "@/lib/logger";

// The admins' shared list of people for the status-change dialog ("Your name").
// GET reads it, POST adds one person ("Add someone else"). Admin-only.

export async function GET() {
  const session = await requireAdmin();
  if (session instanceof NextResponse) return session;
  try {
    return NextResponse.json({ people: await getStatusChangePeople() });
  } catch (err) {
    logger.error("GET /api/admin/settings/status-change-people error:", err);
    return NextResponse.json({ error: "Failed to load the list" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const session = await requireAdmin();
  if (session instanceof NextResponse) return session;

  let body: { name?: unknown; email?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!name || !isValidEmail(email)) {
    return NextResponse.json({ error: "A name and a valid email are required" }, { status: 400 });
  }
  try {
    return NextResponse.json({ people: await addStatusChangePerson({ name: name.slice(0, 200), email: email.slice(0, 254) }) });
  } catch (err) {
    logger.error("POST /api/admin/settings/status-change-people error:", err);
    return NextResponse.json({ error: "Failed to save the person" }, { status: 500 });
  }
}
