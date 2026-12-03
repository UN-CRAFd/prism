"use client";

import { CircleCheck, Loader2 } from "lucide-react";

// Centred empty state with the "nothing to report" checkbox, for a report section that has
// no rows (Partnerships, Transfers, Complementary Funding). Same look as the ProDoc
// Documents tab's "No documents to upload" state. It draws no border or box of its own —
// it sits inside an existing table cell / card.
export function NoRowsEmptyState({
  emptyText, label, confirmedLabel, confirmed, saving, readOnly, onChange,
}: {
  emptyText?: string;
  label: string;
  confirmedLabel: string;
  confirmed: boolean;
  saving: boolean;
  readOnly: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="py-10 flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
      {confirmed && readOnly ? (
        <span className="inline-flex items-center gap-1.5 font-medium text-green-700">
          <CircleCheck className="size-4" />{confirmedLabel}
        </span>
      ) : (
        <>
          {!confirmed && emptyText && <span>{emptyText}</span>}
          {!readOnly && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={saving}
                onChange={(e) => onChange(e.target.checked)}
                className="size-4"
              />
              {label}
              {saving && <Loader2 className="size-3.5 animate-spin" />}
            </label>
          )}
        </>
      )}
    </div>
  );
}
