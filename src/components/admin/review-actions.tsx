"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { StatusChangeDialog, type StatusChangeValues } from "@/components/ui/status-change-dialog";
import { STATUS_APPROVED, STATUS_CLOSED, STATUS_PARTNER_REVIEW } from "@/lib/report-status";
import { prodocStatusLabel, reportStatusLabel } from "@/lib/status-label";
import labels from "@/lib/labels";

// The two admin actions shown in the Back/Next bar of the LAST section of a ProDoc or an
// Annual/Final report while it is "Under Review" (after the partner submitted):
//   Update  → resend to the partner (status "Partner Review"), then back to the list.
//   Approve → ProDoc "Approved" / report "Closed" (shown as "Approved"), then the print
//             version opens in a new tab and the editor shows the locked state.
// The caller decides when to render it (admin only, Under Review, last section, not updates).
type Action = "update" | "approve";

export function ReviewActions({
  kind,
  docId,
  currentStatus,
  onStatusChanged,
  onError,
}: {
  kind: "prodoc" | "report";
  docId: number;
  currentStatus: string;
  /** Called after a successful Approve so the editor can show the new (locked) status. */
  onStatusChanged: (status: string) => void;
  onError: (message: string) => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<Action | null>(null);
  const t = labels.reviewActions;

  const isProdoc = kind === "prodoc";
  const approvedStatus = isProdoc ? STATUS_APPROVED : STATUS_CLOSED;
  const toStatus = pending === "approve" ? approvedStatus : STATUS_PARTNER_REVIEW;
  const statusLabel = isProdoc ? prodocStatusLabel : reportStatusLabel;
  const listPath = isProdoc ? "/admin/projects" : "/admin/reports";
  const printPath = `/${isProdoc ? "prodoc" : "report"}-print/${docId}?auto=1`;

  async function confirm({ actorName, actorEmail, reason }: StatusChangeValues) {
    const action = pending;
    if (!action) return;
    setPending(null);
    // Open the print tab synchronously (inside the click that confirmed) so the popup
    // blocker allows it; its address is set once the status change has gone through.
    const printWindow = action === "approve" ? window.open("about:blank", "_blank") : null;
    try {
      const res = await fetch(`/api/reports/${docId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: action === "approve" ? approvedStatus : STATUS_PARTNER_REVIEW,
          actor_name: actorName || null,
          actor_email: actorEmail || null,
          reason: reason || null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || t.changeStatusFailed);
      }
      if (action === "approve") {
        if (printWindow) printWindow.location.href = printPath;
        onStatusChanged(approvedStatus);
      } else {
        router.push(listPath);
      }
    } catch (e) {
      printWindow?.close();
      onError(e instanceof Error ? e.message : t.changeStatusFailed);
    }
  }

  const lead = "font-bold";
  const rest = "font-normal";

  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button
          type="button"
          variant="outline"
          className="h-auto py-2 cursor-pointer border-[#F1B434] bg-[#FCF5E7] text-[#8C6409] hover:border-[#C98C0E] hover:bg-[#FAE7BE] hover:text-[#8C6409]"
          onClick={() => setPending("update")}
        >
          <span>
            <span className={lead}>{isProdoc ? t.updateLead : t.updateReportLead}</span>{" "}
            <span className={rest}>{isProdoc ? t.updateText : t.updateReportText}</span>
          </span>
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-auto py-2 cursor-pointer border-green-600 bg-green-50 text-green-800 hover:border-green-600 hover:bg-green-100 hover:text-green-800"
          onClick={() => setPending("approve")}
        >
          <span>
            <span className={lead}>{isProdoc ? t.approveLead : t.approveReportLead}</span>{" "}
            <span className={rest}>{isProdoc ? t.approveProdocText : t.approveReportText}</span>
          </span>
        </Button>
      </div>
      <StatusChangeDialog
        open={pending !== null}
        fromStatus={statusLabel(currentStatus)}
        toStatus={statusLabel(toStatus)}
        onCancel={() => setPending(null)}
        onConfirm={confirm}
        people
      />
    </>
  );
}
