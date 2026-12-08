"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "./button";
import { Input } from "./input";
import { Textarea } from "./textarea";
import { Notice } from "./notice";

export interface StatusChangeValues {
  actorName: string;
  reason: string;
}

export interface StatusChangeDialogProps {
  open: boolean;
  fromStatus: string;
  toStatus: string;
  onCancel: () => void;
  onConfirm: (values: StatusChangeValues) => void;
  /** Heading; defaults to "Change status?" (e.g. "Archive project?"). */
  title?: string;
  /** Confirm button text; defaults to "Confirm". */
  confirmLabel?: string;
  /** Red confirm button (deletions). */
  destructive?: boolean;
  /** Confirm stays disabled until a name is entered. */
  requireName?: boolean;
  /** Placeholder for the reason box. */
  reasonPlaceholder?: string;
  /** For deletions: "partner", "project document", … Shows the permanent-deletion warning. */
  deleteItemType?: string;
}

const DELETE_WARNINGS: Record<string, string> = {
  "partner": "This cannot be undone. The partner and its login will be permanently deleted.",
  "project document": "This cannot be undone. The project document and everything entered in it will be permanently deleted.",
  "project report": "This cannot be undone. The report and everything entered in it will be permanently deleted.",
  "project update": "This cannot be undone. The update and everything entered in it will be permanently deleted.",
};

function StatusChangeDialogUI({
  fromStatus,
  toStatus,
  onCancel,
  onConfirm,
  title = "Change status?",
  confirmLabel = "Confirm",
  destructive = false,
  requireName = false,
  reasonPlaceholder = "Why is this status changing?",
  deleteItemType,
}: Omit<StatusChangeDialogProps, "open">) {
  const [actorName, setActorName] = useState("");
  const [reason, setReason] = useState("");

  // Reset fields each time the dialog mounts (open → true triggers a remount
  // via the parent's conditional render).
  useEffect(() => {
    setActorName("");
    setReason("");
  }, []);

  function handleConfirm() {
    if (requireName && !actorName.trim()) return;
    onConfirm({ actorName: actorName.trim(), reason: reason.trim() });
  }

  return (
    /* Backdrop */
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onCancel}
    >
      {/* Scrim */}
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />

      {/* Panel */}
      <div
        className="relative z-10 w-full max-w-sm mx-4 rounded-xl border border-border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6 space-y-4">
          {/* Icon + title */}
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
              {deleteItemType ? <Trash2 className="size-4" /> : <RefreshCw className="size-4" />}
            </span>
            <div>
              <p className="text-sm font-semibold text-foreground leading-snug mb-1">{title}</p>
              {!deleteItemType && (
                <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <span>{fromStatus}</span>
                  <ArrowRight className="size-3.5 shrink-0" />
                  <span>{toStatus}</span>
                </div>
              )}
            </div>
          </div>

          {/* Fields */}
          <div className="space-y-3">
            {deleteItemType && (
              <Notice variant="error">
                <strong>Are you sure?</strong> {DELETE_WARNINGS[deleteItemType] ?? "This cannot be undone."}
              </Notice>
            )}
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Your name</label>
              <Input
                value={actorName}
                onChange={(e) => setActorName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") handleConfirm(); if (e.key === "Escape") onCancel(); }}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Reason</label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={reasonPlaceholder}
                className="min-h-[80px] resize-y"
                onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}
              />
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-2 px-6 pb-5">
          <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" variant={destructive ? "destructive" : "default"} disabled={requireName && !actorName.trim()} onClick={handleConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}

export function StatusChangeDialog({ open, fromStatus, toStatus, onCancel, onConfirm, title, confirmLabel, destructive, requireName, reasonPlaceholder, deleteItemType }: StatusChangeDialogProps) {
  if (!open || typeof window === "undefined") return null;
  return createPortal(
    <StatusChangeDialogUI
      fromStatus={fromStatus}
      toStatus={toStatus}
      onCancel={onCancel}
      onConfirm={onConfirm}
      title={title}
      confirmLabel={confirmLabel}
      destructive={destructive}
      requireName={requireName}
      reasonPlaceholder={reasonPlaceholder}
      deleteItemType={deleteItemType}
    />,
    document.body
  );
}
