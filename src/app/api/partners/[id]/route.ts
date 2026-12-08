import { NextResponse } from "next/server";
import pool, { query } from "@/lib/db";
import { requireAdmin } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { logStatusChange, readDeleteActor } from "@/lib/version-log";
import { clearFailures, partnerKey } from "@/lib/login-throttle";
import { bumpPartnerVersion } from "@/lib/session-version";

const ALLOWED_FIELDS: Record<string, string> = {
  short_name: "short_name",
  long_name: "long_name",
  organization_website: "organization_website",
  mail_account: "mail_account",
};

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  try {
    const { id } = await params;
    const body = await request.json();

    // Password reset clears both hash and set-at so the next share link treats
    // the partner as a first-time visitor and lets them choose a new password.
    if (body.reset_password === true) {
      const rows = await query(
        `UPDATE reporting_platform.partners
            SET password_hash = NULL, password_set_at = NULL
          WHERE id = $1
          RETURNING id`,
        [id]
      );
      if (rows.length === 0) return NextResponse.json({ error: "Partner not found" }, { status: 404 });
      // A reset is how a locked account is unlocked: the partner sets a new
      // password through the next share link.
      await clearFailures(partnerKey(id));
      // …and everyone still signed in with the old password is logged out.
      await bumpPartnerVersion(id);
      return NextResponse.json({ ok: true });
    }

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    for (const [bodyKey, dbCol] of Object.entries(ALLOWED_FIELDS)) {
      const val = body[bodyKey];
      if (val === undefined) continue;
      setClauses.push(`${dbCol} = $${idx++}`);
      values.push(val);
    }

    if (setClauses.length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    values.push(id);
    const rows = await query(
      `UPDATE reporting_platform.partners SET ${setClauses.join(", ")}
       WHERE id = $${idx}
       RETURNING id, short_name, long_name, organization_website, mail_account, created_at, updated_at`,
      values
    );

    if (rows.length === 0) {
      return NextResponse.json({ error: "Partner not found" }, { status: 404 });
    }
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("PUT /api/partners/[id] error:", err);
    return NextResponse.json({ error: "Failed to update partner" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  const actor = await readDeleteActor(request);
  if (!actor) return NextResponse.json({ error: "Please enter your name" }, { status: 400 });

  const client = await pool.connect();
  try {
    const { id } = await params;

    const projects = await client.query(
      `SELECT id FROM reporting_platform.projects WHERE partner_id = $1 LIMIT 1`,
      [id]
    );
    if (projects.rows.length > 0) {
      return NextResponse.json(
        { error: "Cannot delete partner with existing projects. Remove projects first." },
        { status: 409 }
      );
    }

    await client.query("BEGIN");
    const found = await client.query<{ id: number; name: string }>(
      `SELECT id, COALESCE(long_name, short_name) AS name
         FROM reporting_platform.partners WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Partner not found" }, { status: 404 });
    }
    await logStatusChange(
      {
        entity_type: "partner",
        entity_id: found.rows[0].id,
        entity_label: found.rows[0].name,
        project_id: null,
        from_status: null,
        to_status: "Deleted",
        actor_role: "admin",
        actor_name: actor.actorName,
        reason: actor.reason,
      },
      client
    );
    await client.query(`DELETE FROM reporting_platform.partners WHERE id = $1`, [id]);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    logger.error("DELETE /api/partners/[id] error:", err);
    return NextResponse.json({ error: "Failed to delete partner" }, { status: 500 });
  } finally {
    client.release();
  }
}
