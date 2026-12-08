import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireAdmin } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { hasUpdateIndex } from "@/lib/report-conflict";
import { hasUpdateModuleColumns } from "@/lib/update-columns";
import { documentTitle } from "@/lib/project-updates";
import { hasSnapshotCols } from "@/lib/version-log";

// GET /api/version-log — admin-only list of every status-transition entry, enriched for the
// Version Log page. Entries are written by src/lib/version-log.ts and the table is append-only
// (prism_app has INSERT and SELECT only). No write methods are exposed here.
//
// Written entity_type values: "report" (annual / final reports AND project updates — told
// apart by reports.data_type), "prodoc" and "project" (automatic project-status changes and
// archiving). actor_role is "admin" | "partner".
//
// Deletions (to_status "Deleted", written by the DELETE handlers) use entity_type "partner",
// "project", "report" or "update" (a project update), carry the admin's name and optional reason,
// and may have no project (partner deletions).
//
// Enrichment (all computed here, nothing stored):
//   document_label / doc_type  from the reports row (documentTitle), else the stored entity_label
//   days_in_previous_status    days since this document's previous log row (LAG over
//                              entity_type + entity_id), or since reports.created_at for its first
//   days_vs_due                on a submission (→ Under Review) of a report / update with a due
//                              date (reports.report_submission_date): negative = early, positive = late
//   by_label                   partner rows → the organisation; admin rows → actor_name
//   flag_no_note / flag_on_behalf / flag_late computed from the above.
// No row cap: the page loads everything and paginates in the browser.
export async function GET() {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;

  try {
    // Schema-drift guards: these columns come from later migrations.
    const withUpdateIndex = await hasUpdateIndex();
    const withModules = await hasUpdateModuleColumns();
    const withSnapshot = await hasSnapshotCols(); // project_title / partner_name on the log rows

    const rows = await query<Record<string, unknown>>(
      `WITH log AS (
         SELECT vl.*,
                LAG(vl.created_at) OVER (PARTITION BY vl.entity_type, vl.entity_id ORDER BY vl.created_at, vl.id) AS prev_at
           FROM reporting_platform.version_log vl
       )
       SELECT
         l.id, l.entity_type, l.entity_id, l.entity_label, l.project_id,
         l.from_status, l.to_status, l.actor_role, l.actor_org, l.actor_name, l.reason, l.created_at,
         p.id          AS live_project_id,
         p.project_title,
         p.short_name  AS project_short_name,
         p.mptfo_project_number,
         pt.short_name AS partner_short_name,
         pt.long_name  AS partner_long_name,
         ${withSnapshot ? "l.project_title" : "NULL::text"} AS stored_project_title,
         ${withSnapshot ? "l.partner_name" : "NULL::text"}  AS stored_partner_name,
         r.data_type   AS doc_data_type,
         r.report_type AS doc_report_type,
         r.year        AS doc_year,
         ${withModules ? "r.update_types" : "NULL::text[]"} AS doc_update_types,
         ${withUpdateIndex ? "r.update_index" : "NULL::text"} AS doc_update_index,
         FLOOR(EXTRACT(EPOCH FROM (l.created_at - COALESCE(l.prev_at, r.created_at))) / 86400)::int AS days_in_previous_status,
         (l.prev_at IS NULL) AS first_entry,
         CASE WHEN l.to_status = 'Under Review' AND r.report_submission_date IS NOT NULL
              THEN (l.created_at::date - r.report_submission_date)::int END AS days_vs_due
       FROM log l
       LEFT JOIN reporting_platform.projects p  ON p.id  = l.project_id
       LEFT JOIN reporting_platform.partners pt ON pt.id = p.partner_id
       LEFT JOIN reporting_platform.reports r
              ON l.entity_type IN ('report', 'prodoc', 'update') AND r.id = l.entity_id
       ORDER BY l.created_at DESC, l.id DESC`
    );

    const out = rows.map((r) => {
      // Entries written by an older project deletion (entity_type "project", to_status
      // "Deleted") are Project Document deletions.
      const entityType =
        r.entity_type === "project" && r.to_status === "Deleted" ? "prodoc" : (r.entity_type as string);
      const dataType = r.doc_data_type as string | null;
      let docType: "prodoc" | "annual" | "final" | "report" | "update" | "project" | "partner";
      let label: string;
      const isDeletion = r.to_status === "Deleted";
      if (entityType === "partner") {
        docType = "partner";
        label = "Partner";
      } else if (entityType === "project") {
        docType = "project";
        label = "Project status";
      } else if (dataType) {
        label = documentTitle({
          data_type: dataType,
          report_type: r.doc_report_type as string | null,
          year: r.doc_year as number,
          update_types: r.doc_update_types as string[] | null,
          update_index: r.doc_update_index as string | null,
        });
        docType =
          dataType === "prodoc" ? "prodoc"
          : dataType === "update" ? "update"
          : r.doc_report_type === "final" ? "final"
          : r.doc_report_type === "annual" || !r.doc_report_type ? "annual"
          : "report";
      } else {
        // The document row is gone: fall back to what was logged.
        label = (r.entity_label as string | null) ?? (entityType === "prodoc" ? "Project Document" : "Report");
        const stored = (r.entity_label as string | null) ?? "";
        docType =
          entityType === "prodoc" ? "prodoc"
          : entityType === "update" ? "update"
          : stored.startsWith("Final") ? "final"
          : stored.startsWith("Annual") ? "annual"
          : "report";
      }

      const role = r.actor_role as string;
      // A deleted project (or document) keeps its rows: fall back to what was stored on the row.
      // Partner entries belong to no project.
      const noProject = entityType === "partner";
      const projectDeleted = !noProject && r.live_project_id == null;
      const projectTitle = noProject
        ? "—"
        : (r.project_title as string | null) ?? (r.stored_project_title as string | null) ?? "Deleted project";
      const partnerName =
        (r.partner_long_name as string | null) ??
        (r.partner_short_name as string | null) ??
        (r.stored_partner_name as string | null) ??
        (noProject ? (r.entity_label as string | null) : null);
      const byLabel =
        entityType === "project" && !isDeletion
          ? "PRISM (automatic)"
          : role === "partner"
          ? ((r.actor_org as string | null) ?? partnerName ?? "Partner")
          : ((r.actor_name as string | null)?.trim() || "CRAF’d Secretariat");

      const isSubmission = r.to_status === "Under Review" && entityType !== "project";
      const daysVsDue = r.days_vs_due as number | null;
      return {
        id: r.id,
        entity_type: entityType,
        entity_id: r.entity_id,
        project_id: r.project_id,
        // Stable grouping key: the id while the project exists, else its stored title.
        project_key: noProject ? `partner:${r.entity_id}` : r.project_id != null ? String(r.project_id) : `deleted:${projectTitle}`,
        project_deleted: projectDeleted,
        project_title: projectTitle,
        project_short_name: r.project_short_name,
        mptfo_project_number: r.mptfo_project_number,
        partner_short_name: r.partner_short_name,
        partner_name: partnerName,
        document_label: label,
        doc_type: docType,
        doc_year: r.doc_year ?? null,
        from_status: r.from_status,
        to_status: r.to_status,
        actor_role: role,
        by_label: byLabel,
        reason: r.reason,
        created_at: r.created_at,
        days_in_previous_status: r.days_in_previous_status ?? null,
        first_entry: r.first_entry,
        days_vs_due: daysVsDue,
        // Admin status moves should carry a note (partner rows never do).
        flag_no_note: role === "admin" && !isDeletion && !((r.reason as string | null) ?? "").trim() && entityType !== "project",
        // Only when CRAF'd submits for the partner: an admin move from a partner-editable
        // status (Open / Partner Review) into CRAF'd review.
        flag_on_behalf:
          role === "admin" && isSubmission && (r.from_status === "Open" || r.from_status === "Partner Review"),
        flag_late: daysVsDue != null && daysVsDue > 0 && isSubmission ? daysVsDue : null,
      };
    });

    return NextResponse.json(out);
  } catch (err) {
    logger.error("GET /api/version-log error:", err);
    return NextResponse.json({ error: "Request failed" }, { status: 500 });
  }
}
