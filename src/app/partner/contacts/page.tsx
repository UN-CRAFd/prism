"use client";

export const dynamic = "force-dynamic";

import { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/lib/auth-context";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Plus, Contact } from "lucide-react";
import {
  Field, LoadingState, ErrorBanner, FormShell, HoverActions, PageHeader,
} from "@/components/admin/shared";
import labels from "@/lib/labels";
import { cn } from "@/lib/utils";

interface Partner {
  id: number;
  short_name: string | null;
  long_name: string | null;
}

interface PartnerContact {
  id: number;
  partner_id: number;
  name: string;
  organization: string | null;
  job_title: string | null;
  email: string | null;
  // Projects this contact is linked to (from the project contacts), with their roles.
  projects?: { project_id: number; project_title: string; project_short_name: string | null; roles: string | null }[];
}

const CONTACT_ERROR_MSG = "Fill in all fields to save this contact.";
const ERR_INPUT = "border-destructive focus-visible:ring-destructive";

export default function PartnerContactsPage() {
  const { user } = useAuth();

  const [partnerId, setPartnerId] = useState<number | null>(null);
  const [contacts, setContacts] = useState<PartnerContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [email, setEmail] = useState("");
  // Set after a failed Save: empty required fields get a red outline until filled.
  const [showErrors, setShowErrors] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const pRes = await fetch("/api/partners");
      if (!pRes.ok) throw new Error("Failed to load organization");
      const partners: Partner[] = await pRes.json();
      const mine = partners.find(
        (p) =>
          (p.short_name && p.short_name.toLowerCase() === user.id.toLowerCase()) ||
          p.short_name === user.organization
      );
      if (!mine) {
        setPartnerId(null);
        setContacts([]);
        setError("We couldn't find your organization.");
        return;
      }
      setPartnerId(mine.id);
      const cRes = await fetch(`/api/partner-contacts?partner_id=${mine.id}`);
      if (!cRes.ok) throw new Error("Failed to load contacts");
      setContacts(await cRes.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { load(); }, [load]);

  function resetForm() {
    setName(""); setOrganization(""); setJobTitle(""); setEmail("");
    setEditId(null); setShowForm(false); setFormError(null); setShowErrors(false);
  }

  function startEdit(c: PartnerContact) {
    setName(c.name);
    setOrganization(c.organization || "");
    setJobTitle(c.job_title || "");
    setEmail(c.email || "");
    setEditId(c.id); setShowForm(true); setFormError(null); setShowErrors(false);
  }

  async function handleSubmit() {
    if (!name.trim() || !organization.trim() || !jobTitle.trim() || !email.trim()) {
      setShowErrors(true); setFormError(CONTACT_ERROR_MSG); return;
    }
    if (!editId && partnerId == null) { setFormError("Organization not loaded yet"); return; }
    setSaving(true); setFormError(null);
    try {
      const body = editId
        ? { id: editId, name: name.trim(), organization: organization.trim(), job_title: jobTitle.trim(), email: email.trim() }
        : { partner_id: partnerId, name: name.trim(), organization: organization.trim(), job_title: jobTitle.trim(), email: email.trim() };
      const res = await fetch("/api/partner-contacts", {
        method: editId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) { const err = await res.json(); throw new Error(err.error || "Failed to save"); }
      resetForm(); load();
    } catch (e) { setFormError(e instanceof Error ? e.message : "Unknown error"); }
    finally { setSaving(false); }
  }

  const confirm = useConfirm();

  async function handleDelete(id: number) {
    if (!await confirm({ message: "Delete this contact?" })) return;
    const res = await fetch(`/api/partner-contacts?id=${id}`, { method: "DELETE" });
    if (!res.ok) { const err = await res.json(); alert(err.error || "Failed to delete"); return; }
    load();
  }

  return (
    <div className="flex flex-col h-full">
      <PageHeader title="Project Contacts" description="Update your project contacts in this section. If a focal point or project lead has changed, edit the existing contact’s information rather than adding a new contact." />

      <div className="flex-1 overflow-auto px-8 py-6">
        {error && <ErrorBanner message={error} />}

        {loading ? (
          <LoadingState />
        ) : partnerId == null ? null : contacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <Contact className="size-8 opacity-30" />
            <p className="text-sm">No contacts added yet. Click below to add your first.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {contacts.map((c) => (
              <div key={c.id} className="group flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-base font-semibold truncate">{c.name}</p>
                  <p className="text-sm text-muted-foreground truncate">
                    {[c.organization, c.job_title].filter(Boolean).join(" · ") || "—"}
                    {c.email ? ` · ${c.email}` : ""}
                  </p>
                  {(c.projects?.length ?? 0) > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {c.projects!.map((pr) => {
                        const roles = (pr.roles ?? "").split("|").filter(Boolean).join(", ");
                        const projectName = pr.project_short_name || pr.project_title;
                        return (
                          <Badge key={pr.project_id} variant="outline" className="text-xs font-normal">
                            {roles ? `${projectName} · ${roles}` : projectName}
                          </Badge>
                        );
                      })}
                    </div>
                  )}
                </div>
                <HoverActions onEdit={() => startEdit(c)} onDelete={() => handleDelete(c.id)} />
              </div>
            ))}
          </div>
        )}

        {showForm && (
          <div className="mt-4">
          <FormShell
            title={editId ? "Edit contact" : "New contact"}
            onClose={resetForm}
            error={formError}
            saving={saving}
            editMode={!!editId}
            onCancel={resetForm}
            onSubmit={handleSubmit}
          >
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <Field label="Name" required>
                <Input value={name} className={cn(showErrors && !name.trim() && ERR_INPUT)} onChange={(e) => setName(e.target.value)} placeholder={labels.common.placeholders.fullName} />
              </Field>
              <Field label="Organization" required>
                <Input value={organization} className={cn(showErrors && !organization.trim() && ERR_INPUT)} onChange={(e) => setOrganization(e.target.value)} placeholder="e.g. UN OCHA" />
              </Field>
              <Field label="Job title" required>
                <Input value={jobTitle} className={cn(showErrors && !jobTitle.trim() && ERR_INPUT)} onChange={(e) => setJobTitle(e.target.value)} placeholder="e.g. Project Lead" />
              </Field>
              <Field label="Email" required>
                <Input value={email} className={cn(showErrors && !email.trim() && ERR_INPUT)} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.org" type="email" />
              </Field>
            </div>
          </FormShell>
          </div>
        )}

        {/* Add button: below the list, right-aligned, like the in-editor Add buttons. */}
        {!showForm && partnerId != null && (
          <div className="mt-4 flex justify-end">
            <Button type="button" variant="add" size="sm" onClick={() => { resetForm(); setShowForm(true); }} className="gap-1">
              <Plus className="size-4" />Add contact
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
