import { NextRequest, NextResponse } from "next/server";
import pool, { query } from "@/lib/db";
import { requireSession, guardProject } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { logStatusChange } from "@/lib/version-log";
import { getWordLimits } from "@/lib/word-limits";
import { narrativeLimitKey } from "@/lib/limits";
import { wordCount } from "@/lib/word-count";
import { isPartnerEditable, editableStatusParam } from "@/lib/report-status";

// POST /api/prodoc-submit — partner submits their project document for review.
// Transitions status Open / Partner Review → Under Review, which locks partner editing.
// Blocked if required fields are missing or if the tranche/budget totals don't
// match the requested funding amount within the allowed tolerance ($1 rounding).
export async function POST(request: NextRequest) {
  try {
    const session = await requireSession();
    if (session instanceof NextResponse) return session;

    const body = await request.json();
    const projectId = body.project_id;
    const checkOnly = body.check_only === true;
    if (!projectId) {
      return NextResponse.json({ error: "project_id is required" }, { status: 400 });
    }

    const gate = await guardProject(session, projectId);
    if (gate) return gate;

    const prodocRows = await query<{ id: number; status: string; authorized: boolean | null }>(
      `SELECT r.id, r.status, r.authorized
         FROM reporting_platform.reports r
        WHERE r.project_id = $1 AND r.data_type = 'prodoc'
        LIMIT 1`,
      [projectId]
    );
    if (prodocRows.length === 0) {
      return NextResponse.json({ error: "Project document not found" }, { status: 404 });
    }
    const prodoc = prodocRows[0];

    if (!isPartnerEditable(prodoc.status)) {
      if (checkOnly) {
        return NextResponse.json({ ok: true, alreadySubmitted: true });
      }
      return NextResponse.json(
        { error: "This project document has already been submitted and cannot be submitted again." },
        { status: 409 }
      );
    }

    // Validate required project fields, tranche total, and budget total in one query.
    const fundingRows = await query<{
      project_title: string | null;
      grant_size_usd: string | null;
      project_start_date: string | null;
      project_duration_months: number | null;
      geographic_scope: string | null;
      gender_equality_marker: string | null;
      description: string | null;
      tranche_total: string;
      budget_total: string;
    }>(
      `SELECT
         p.project_title, p.grant_size_usd, p.project_start_date,
         p.project_duration_months, p.geographic_scope, p.gender_equality_marker, p.description,
         COALESCE(SUM(tc.amount), 0) AS tranche_total,
         ROUND(COALESCE(
           (SELECT SUM(b.approved_amount)
            FROM reporting_platform.expenditure_budgets b
            WHERE b.project_id = p.id
              AND b.year = ANY (reporting_platform.project_year_range(p.project_start_date, p.project_duration_months))
           ), 0
         ) * (1 + COALESCE(p.indirect_cost_rate, 0.07)), 2) AS budget_total
         FROM reporting_platform.projects p
         LEFT JOIN reporting_platform.project_tranche_cells tc ON tc.project_id = p.id
        WHERE p.id = $1
        GROUP BY p.id`,
      [projectId]
    );
    if (fundingRows.length === 0) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const proj = fundingRows[0];

    // Check required fields before validating the tranche total.
    const emptyFields: string[] = [];
    if (!proj.project_title?.trim()) emptyFields.push("Project name");
    if (!proj.grant_size_usd) emptyFields.push("Requested funding amount");
    if (!proj.project_start_date) emptyFields.push("Start date");
    if (proj.project_duration_months == null) emptyFields.push("Duration (months)");
    if (!proj.geographic_scope?.trim()) emptyFields.push("Geographic scope");
    if (wordCount(proj.description) === 0) emptyFields.push("Description");
    if (!proj.gender_equality_marker?.trim()) emptyFields.push("Gender Equality Marker");
    if (emptyFields.length > 0) {
      return NextResponse.json(
        { error: `Complete required fields in General: ${emptyFields.join(", ")}.` },
        { status: 422 }
      );
    }

    // Validate word limits.
    const limits = await getWordLimits();
    const titleLimit = limits.limit("prodoc.project_title");
    if (wordCount(proj.project_title) > titleLimit) {
      return NextResponse.json(
        { error: `Shorten the project name to ${titleLimit.toLocaleString("en-US")} words or fewer.` },
        { status: 422 }
      );
    }
    if (proj.description) {
      const descLimit = limits.limit("prodoc.description");
      if (wordCount(proj.description) > descLimit) {
        return NextResponse.json(
          { error: `Shorten the project description to ${descLimit.toLocaleString("en-US")} words or fewer.` },
          { status: 422 }
        );
      }
    }

    const narrativeRows = await query<{ narrative_key: string; label: string | null; answer: string | null }>(
      `SELECT narrative_key, label, answer
         FROM reporting_platform.project_narratives
        WHERE project_id = $1
        ORDER BY sort_order, id`,
      [projectId]
    );
    for (const nr of narrativeRows) {
      const lim = limits.limit(narrativeLimitKey(nr.narrative_key));
      if (wordCount(nr.answer) > lim) {
        const label = nr.label || nr.narrative_key;
        return NextResponse.json(
          { error: `Shorten the answer to "${label}" to ${lim.toLocaleString("en-US")} words or fewer.` },
          { status: 422 }
        );
      }
    }

    const budgetNoteLimit = limits.limit("expenditure_budget_category_notes.description");
    const budgetNotes = await query<{ description: string | null }>(
      `SELECT description FROM reporting_platform.expenditure_budget_category_notes WHERE project_id = $1`,
      [projectId]
    );
    if (budgetNotes.some((r) => wordCount(r.description) > budgetNoteLimit)) {
      return NextResponse.json(
        { error: `Shorten each budget category description to ${budgetNoteLimit.toLocaleString("en-US")} words or fewer.` },
        { status: 422 }
      );
    }

    // Validate tranche and budget totals against the requested funding amount.
    // Tolerance: each total must be within [grant_size_usd − $1, grant_size_usd].
    // Exceeding the requested amount is never accepted; being more than $1 short
    // is also rejected. A gap of up to $1.00 (e.g. from rounding) is allowed.
    const fmt = (v: number) =>
      v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const approved = parseFloat(proj.grant_size_usd!);

    const trancheTotal = parseFloat(proj.tranche_total);
    const trancheDiffCents = Math.round(approved * 100) - Math.round(trancheTotal * 100);
    if (trancheDiffCents < 0 || trancheDiffCents > 100) {
      return NextResponse.json(
        {
          error: trancheDiffCents < 0
            ? `The tranche release schedule is ${fmt(Math.abs(trancheDiffCents) / 100)} over the requested funding amount.`
            : `The tranche release schedule is ${fmt(trancheDiffCents / 100)} under the requested funding amount.`,
        },
        { status: 422 }
      );
    }

    const budgetTotal = parseFloat(proj.budget_total);
    const budgetDiffCents = Math.round(approved * 100) - Math.round(budgetTotal * 100);
    if (budgetDiffCents < 0 || budgetDiffCents > 100) {
      return NextResponse.json(
        {
          error: budgetDiffCents < 0
            ? `The total budget is ${fmt(Math.abs(budgetDiffCents) / 100)} over the requested funding amount.`
            : `The total budget is ${fmt(budgetDiffCents / 100)} under the requested funding amount.`,
        },
        { status: 422 }
      );
    }

    const missingDatesRows = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM reporting_platform.project_tranche_cells
        WHERE project_id = $1 AND amount > 0 AND release_date IS NULL`,
      [projectId]
    );
    if ((missingDatesRows[0]?.count ?? 0) > 0) {
      return NextResponse.json(
        { error: "Add a release date for every tranche with an amount in the tranche release schedule." },
        { status: 422 }
      );
    }

    // Documents are optional, but the partner must either upload one or confirm
    // there is nothing to upload.
    const docsRows = await query<{ ok: boolean }>(
      `SELECT p.no_documents_confirmed
              OR EXISTS (SELECT 1 FROM reporting_platform.project_documents d WHERE d.project_id = p.id)
              AS ok
         FROM reporting_platform.projects p WHERE p.id = $1`,
      [projectId]
    );
    if (docsRows[0]?.ok !== true) {
      return NextResponse.json(
        { error: "In Documents, upload a document or confirm there are no documents to upload." },
        { status: 422 }
      );
    }

    if (checkOnly) return NextResponse.json({ ok: true });

    // The data-use agreement on the Review & Submit tab (reports.authorized on the
    // prodoc row). Checked only on a real submit: check_only lists what's missing
    // in the content, and the page shows the checkbox state itself.
    if (prodoc.authorized !== true) {
      return NextResponse.json(
        { error: "Tick the data-use agreement on the Review & Submit page." },
        { status: 422 }
      );
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const updated = await client.query<{ id: number; status: string }>(
        `UPDATE reporting_platform.reports
            SET status = 'Under Review',
                submitted_at = now()
          WHERE id = $1 AND status = ANY($2::text[])
          RETURNING id, status`,
        [prodoc.id, editableStatusParam()]
      );
      if (updated.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "This project document has already been submitted and cannot be submitted again." },
          { status: 409 }
        );
      }

      await logStatusChange(
        {
          entity_type: "prodoc",
          entity_id: prodoc.id,
          entity_label: "Project Document",
          project_id: Number(projectId),
          from_status: prodoc.status,
          to_status: "Under Review",
          actor_role: session.role,
          actor_org: session.org ?? null,
          actor_name: null,
          reason: null,
        },
        client
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    logger.info("ProDoc submitted", { project_id: projectId, prodoc_id: prodoc.id, org: session.org });
    return NextResponse.json({ ok: true, status: "Under Review" });
  } catch (err) {
    logger.error("POST /api/prodoc-submit error:", err);
    return NextResponse.json({ error: "Failed to submit project document" }, { status: 500 });
  }
}
