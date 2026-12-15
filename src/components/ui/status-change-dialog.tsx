"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "./button";
import { Input } from "./input";
import { Textarea } from "./textarea";
import { Notice } from "./notice";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import labels from "@/lib/labels";
import { isValidEmail, type StatusChangePerson } from "@/lib/status-change-person";

export interface StatusChangeValues {
  actorName: string;
  /** Only set in `people` mode: the picked person's email. */
  actorEmail?: string;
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
  /** Workflow status changes: "Your name" is a dropdown of the admins' shared list (name • email,
   *  plus "Add someone else"), and name and reason are both required. */
  people?: boolean;
  /** Placeholder for the reason box. */
  reasonPlaceholder?: string;
  /** For deletions: "partner", "project document", … Shows the permanent-deletion warning. */
  deleteItemType?: string;
}

const ADD_NEW = "__add_new__";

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
  people = false,
  reasonPlaceholder = "Why is this status changing?",
  deleteItemType,
}: Omit<StatusChangeDialogProps, "open">) {
  const [actorName, setActorName] = useState("");
  const [reason, setReason] = useState("");
  // `people` mode: the shared list, the picked person (an email, or ADD_NEW) and the inline new person.
  const [list, setList] = useState<StatusChangePerson[]>([]);
  const [listError, setListError] = useState(false);
  const [picked, setPicked] = useState("");
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState(false);
  const t = labels.adminUiCommon.statusDialog;

  // Reset fields each time the dialog mounts (open → true triggers a remount
  // via the parent's conditional render).
  useEffect(() => {
    setActorName("");
    setReason("");
  }, []);

  useEffect(() => {
    if (!people) return;
    let cancelled = false;
    fetch("/api/admin/settings/status-change-people")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const d = await r.json() as { people: StatusChangePerson[] };
        if (!cancelled) setList(d.people);
      })
      .catch(() => { if (!cancelled) setListError(true); });
    return () => { cancelled = true; };
  }, [people]);

  const adding = picked === ADD_NEW;
  const pickedPerson = list.find((p) => p.email === picked) ?? null;
  const peopleReady = adding
    ? newName.trim() !== "" && isValidEmail(newEmail.trim())
    : pickedPerson !== null;
  const canConfirm = people ? peopleReady && reason.trim() !== "" && !saving : !(requireName && !actorName.trim());

  async function handleConfirm() {
    if (!canConfirm) return;
    if (!people) {
      onConfirm({ actorName: actorName.trim(), reason: reason.trim() });
      return;
    }
    if (pickedPerson) {
      onConfirm({ actorName: pickedPerson.name, actorEmail: pickedPerson.email, reason: reason.trim() });
      return;
    }
    // "Add someone else": save to the shared list first, then use them.
    setSaving(true);
    setAddError(false);
    try {
      const res = await fetch("/api/admin/settings/status-change-people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), email: newEmail.trim() }),
      });
      if (!res.ok) throw new Error();
      onConfirm({ actorName: newName.trim(), actorEmail: newEmail.trim(), reason: reason.trim() });
    } catch {
      setAddError(true);
      setSaving(false);
    }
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
            {people ? (
              <div className="space-y-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Your name</label>
                  <Select value={picked} onValueChange={(v) => { setPicked(v); setAddError(false); }}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder={t.selectPerson} />
                    </SelectTrigger>
                    <SelectContent>
                      {list.map((p) => (
                        <SelectItem key={p.email} value={p.email}>
                          <span className="font-bold text-black">{p.name}</span>
                          <span aria-hidden> • </span>
                          <span className="italic text-neutral-500">{p.email}</span>
                        </SelectItem>
                      ))}
                      <SelectItem value={ADD_NEW}>{t.addSomeoneElse}</SelectItem>
                    </SelectContent>
                  </Select>
                  {listError && <p className="text-xs text-destructive">{t.loadFailed}</p>}
                </div>
                {adding && (
                  <div className="grid grid-cols-2 gap-2">
                    <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t.newName} aria-label={t.newName} />
                    <Input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder={t.newEmail} aria-label={t.newEmail} />
                  </div>
                )}
                {addError && <p className="text-xs text-destructive">{t.addFailed}</p>}
              </div>
            ) : (
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Your name</label>
              <Input
                value={actorName}
                onChange={(e) => setActorName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") handleConfirm(); if (e.key === "Escape") onCancel(); }}
              />
            </div>
            )}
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
          <Button size="sm" variant={destructive ? "destructive" : "default"} disabled={!canConfirm} onClick={handleConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}

export function StatusChangeDialog({ open, fromStatus, toStatus, onCancel, onConfirm, title, confirmLabel, destructive, requireName, people, reasonPlaceholder, deleteItemType }: StatusChangeDialogProps) {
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
      people={people}
      reasonPlaceholder={reasonPlaceholder}
      deleteItemType={deleteItemType}
    />,
    document.body
  );
}
