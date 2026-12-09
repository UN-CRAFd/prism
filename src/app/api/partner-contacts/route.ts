import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireSession, requireAdmin, guardPartner, guardPartnerRow, guardProject, resolvePartnerId } from "@/lib/authz";
import { logger } from "@/lib/logger";

// Partner contacts (people at a partner organization).
//   GET ?partner_id=X → that partner's contacts (partner view)
//   GET ?project_id=X → contacts of every partner involved in the project (lead +
//                       editors) that the caller may see, each tagged with its
//                       owning partner. Used by the prodoc contact picker.
//   GET               → all contacts with partner context (admin view)
//   POST { partner_id, name, organization, job_title, email } — all five required (400 if empty)
//   PATCH { id, name, organization, job_title, email } — all four fields required (400 if empty)
//   DELETE ?id=


export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  const partnerId = req.nextUrl.searchParams.get("partner_id");
  const projectId = req.nextUrl.searchParams.get("project_id");
  try {
    if (projectId) {
      // Guarded by project access: the lead and editor partners (and admins) may
      // enumerate the involved partners. Contact visibility is narrower — a
      // partner sees only their own org's contacts; an admin sees all.
      const gate = await guardProject(session, projectId);
      if (gate) return gate;

      const partners = await query<{
        id: number; short_name: string | null; long_name: string | null; is_lead: boolean;
      }>(
        `SELECT p.id, p.short_name, p.long_name, TRUE AS is_lead
           FROM reporting_platform.projects pr
           JOIN reporting_platform.partners p ON p.id = pr.partner_id
          WHERE pr.id = $1
          UNION
         SELECT p.id, p.short_name, p.long_name, FALSE AS is_lead
           FROM reporting_platform.project_editors pe
           JOIN reporting_platform.partners p ON p.id = pe.partner_id
          WHERE pe.project_id = $1
          ORDER BY is_lead DESC, short_name ASC`,
        [projectId]
      );

      const callerPartnerId = session.role === "admin" ? null : await resolvePartnerId(session);
      const involvedIds = partners.map((p) => p.id);
      // Admins see contacts for every involved partner; a partner sees only its own.
      const visibleIds =
        session.role === "admin"
          ? involvedIds
          : involvedIds.filter((id) => id === callerPartnerId);

      const contacts = visibleIds.length
        ? await query(
            `SELECT id, partner_id, name, organization, job_title, email, sort_order
               FROM reporting_platform.partner_contacts
              WHERE partner_id = ANY($1::int[])
              ORDER BY partner_id ASC, sort_order ASC, id ASC`,
            [visibleIds]
          )
        : [];

      return NextResponse.json({
        partners: partners.map((p) => ({
          ...p,
          // Whether the caller may create/link contacts for this partner.
          can_manage: session.role === "admin" || p.id === callerPartnerId,
        })),
        contacts,
      });
    }

    if (partnerId) {
      const gate = await guardPartner(session, partnerId);
      if (gate) return gate;
      const rows = await query(
        `SELECT c.id, c.partner_id, c.name, c.organization, c.job_title, c.email, c.sort_order,
              COALESCE(
                (SELECT jsonb_agg(jsonb_build_object(
                          'project_id', p.id,
                          'project_title', p.project_title,
                          'project_short_name', p.short_name,
                          'roles', pc.roles
                        ) ORDER BY p.project_title)
                   FROM reporting_platform.project_contacts pc
                   JOIN reporting_platform.projects p ON p.id = pc.project_id
                  WHERE pc.contact_id = c.id),
                '[]'::jsonb
              ) AS projects
           FROM reporting_platform.partner_contacts c
          WHERE c.partner_id = $1
          ORDER BY c.sort_order ASC, c.id ASC`,
        [partnerId]
      );
      return NextResponse.json(rows);
    }

    // Cross-partner listing (admin contacts view).
    const gate = await requireAdmin();
    if (gate instanceof NextResponse) return gate;
    const rows = await query(
      `SELECT c.id, c.partner_id, c.name, c.organization, c.job_title, c.email, c.sort_order,
              p.short_name AS partner_short_name, p.long_name AS partner_long_name,
              COALESCE(
                (SELECT jsonb_agg(jsonb_build_object(
                          'project_id', p2.id,
                          'project_title', p2.project_title,
                          'project_short_name', p2.short_name,
                          'roles', pc.roles
                        ) ORDER BY p2.project_title)
                   FROM reporting_platform.project_contacts pc
                   JOIN reporting_platform.projects p2 ON p2.id = pc.project_id
                  WHERE pc.contact_id = c.id),
                '[]'::jsonb
              ) AS projects
         FROM reporting_platform.partner_contacts c
         JOIN reporting_platform.partners p ON p.id = c.partner_id
        ORDER BY p.short_name, c.sort_order ASC, c.id ASC`
    );
    return NextResponse.json(rows);
  } catch (err) {
    logger.error("GET /api/partner-contacts error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const partnerId = body.partner_id;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const organization = typeof body.organization === "string" ? body.organization.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const jobTitle = typeof body.job_title === "string" ? body.job_title.trim() : "";
  if (!partnerId) return NextResponse.json({ error: "partner_id is required" }, { status: 400 });
  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  if (!jobTitle) return NextResponse.json({ error: "Job title is required." }, { status: 400 });
  if (!organization) return NextResponse.json({ error: "Organization is required." }, { status: 400 });
  if (organization.length > 200) return NextResponse.json({ error: "Organization must be 200 characters or fewer." }, { status: 400 });
  if (!email) return NextResponse.json({ error: "Email is required." }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardPartner(session, partnerId as string | number);
  if (gate) return gate;

  try {
    const existing = await query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM reporting_platform.partner_contacts WHERE partner_id = $1`,
      [partnerId]
    );
    const nextOrder = Number(existing[0].count) + 1;

    const rows = await query(
      `INSERT INTO reporting_platform.partner_contacts (partner_id, name, organization, job_title, email, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [partnerId, name, organization, jobTitle, email, nextOrder]
    );
    return NextResponse.json(rows[0], { status: 201 });
  } catch (err) {
    logger.error("POST /api/partner-contacts error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { id } = body;
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const patchName = typeof body.name === "string" ? body.name.trim() : "";
  const patchJobTitle = typeof body.job_title === "string" ? body.job_title.trim() : "";
  const patchEmail = typeof body.email === "string" ? body.email.trim() : "";
  const patchOrganization = typeof body.organization === "string" ? body.organization.trim() : "";
  if (!patchName) return NextResponse.json({ error: "Name is required." }, { status: 400 });
  if (!patchJobTitle) return NextResponse.json({ error: "Job title is required." }, { status: 400 });
  if (!patchEmail) return NextResponse.json({ error: "Email is required." }, { status: 400 });
  if (!patchOrganization) return NextResponse.json({ error: "Organization is required." }, { status: 400 });
  if (patchOrganization.length > 200) return NextResponse.json({ error: "Organization must be 200 characters or fewer." }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardPartnerRow(session, "partner_contacts", id as string | number);
  if (gate) return gate;

  try {
    const updateFields = ["name", "organization", "job_title", "email"];
    const values = [patchName, patchOrganization, patchJobTitle, patchEmail, id];
    const setClause = updateFields.map((f, i) => `${f} = $${i + 1}`).join(", ");
    const rows = await query(
      `UPDATE reporting_platform.partner_contacts
          SET ${setClause}, updated_at = NOW()
        WHERE id = $${updateFields.length + 1}
      RETURNING *`,
      values
    );
    if (!rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(rows[0]);
  } catch (err) {
    logger.error("PATCH /api/partner-contacts error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const gate = await guardPartnerRow(session, "partner_contacts", id);
  if (gate) return gate;

  try {
    await query(`DELETE FROM reporting_platform.partner_contacts WHERE id = $1`, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error("DELETE /api/partner-contacts error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
