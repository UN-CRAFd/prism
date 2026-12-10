"use client";

export const dynamic = "force-dynamic";

import { useState, useEffect, useCallback, useMemo, Fragment } from "react";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { MultiSelect } from "@/components/ui/multi-select";
import { Plus, Contact, Trash2, ChevronDown, ChevronRight } from "lucide-react";
import {
  Dash, Field, LoadingState, ErrorBanner, FormShell, RowActions, PageHeader,
  FilterBar, SearchInput,
} from "@/components/admin/shared";
import { Combobox, type ComboboxItem } from "@/components/ui/combobox";
import { cn, shortName, LINK_CLASS } from "@/lib/utils";
import labels from "@/lib/labels";
import { CONTACT_ROLES } from "@/lib/contact-roles";
import { Hint } from "@/components/ui/hint";

const NONE = "none";
// Table cells default to nowrap; let them wrap (and break long emails / names) instead of overflowing.
const WRAP = "whitespace-normal break-words [overflow-wrap:anywhere] min-w-0";
const g = labels.generalInfo;

interface Partner {
  id: number;
  short_name: string | null;
  long_name: string | null;
}

interface Project {
  id: number;
  partner_id: number;
  project_title: string;
  short_name: string | null;
}

interface ProjectLink {
  id: number;
  project_id: number;
  contact_id: number;
  roles: string | null;
  project_title: string;
  project_short_name: string | null;
}

interface PartnerContact {
  id: number;
  partner_id: number;
  name: string;
  organization: string | null;
  job_title: string | null;
  email: string | null;
  partner_short_name: string | null;
  partner_long_name: string | null;
}

const ERR_INPUT = "border-destructive focus-visible:ring-destructive";

export default function ContactsPage() {
  const t = labels.adminPagesContacts;
  const [contacts, setContacts] = useState<PartnerContact[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [links, setLinks] = useState<ProjectLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingLink, setAddingLink] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");

  function toggleGroup(partnerId: number) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(partnerId)) next.delete(partnerId); else next.add(partnerId);
      return next;
    });
  }

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [partnerId, setPartnerId] = useState("");
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [email, setEmail] = useState("");
  // Set after a failed Save: empty required fields get a red outline until filled.
  const [showErrors, setShowErrors] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, pRes, prRes, lRes] = await Promise.all([
        fetch("/api/partner-contacts"),
        fetch("/api/partners"),
        fetch("/api/projects"),
        fetch("/api/project-contacts"),
      ]);
      if (!cRes.ok || !pRes.ok || !prRes.ok || !lRes.ok) throw new Error(t.fetchFailed);
      setContacts(await cRes.json());
      setPartners(await pRes.json());
      setProjects(await prRes.json());
      setLinks(await lRes.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : t.unknownError);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  function resetForm() {
    setPartnerId(""); setName(""); setOrganization(""); setJobTitle(""); setEmail("");
    setEditId(null); setShowForm(false); setFormError(null); setShowErrors(false);
  }

  function startEdit(c: PartnerContact) {
    setPartnerId(String(c.partner_id));
    setName(c.name);
    setOrganization(c.organization || "");
    setJobTitle(c.job_title || "");
    setEmail(c.email || "");
    setEditId(c.id); setShowForm(true); setFormError(null); setShowErrors(false);
  }

  async function handleSubmit() {
    if (!partnerId || !name.trim() || !organization.trim() || !jobTitle.trim() || !email.trim()) {
      setShowErrors(true); setFormError(t.fillAllFields); return;
    }
    setSaving(true); setFormError(null);
    try {
      const body = editId
        ? { id: editId, name: name.trim(), organization: organization.trim(), job_title: jobTitle.trim(), email: email.trim() }
        : { partner_id: Number(partnerId), name: name.trim(), organization: organization.trim(), job_title: jobTitle.trim(), email: email.trim() };
      const res = await fetch("/api/partner-contacts", {
        method: editId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) { const err = await res.json(); throw new Error(err.error || t.saveFailed); }
      resetForm(); load();
    } catch (e) { setFormError(e instanceof Error ? e.message : t.unknownError); }
    finally { setSaving(false); }
  }

  const confirm = useConfirm();

  async function handleDelete(id: number) {
    if (!await confirm({ message: t.deleteConfirm })) return;
    const res = await fetch(`/api/partner-contacts?id=${id}`, { method: "DELETE" });
    if (!res.ok) { const err = await res.json(); alert(err.error || t.deleteFailed); return; }
    load();
  }

  // ── Project links (per contact, saved immediately) ────────────────────────
  async function addProjectLink(projectId: number) {
    if (!editId) return;
    setAddingLink(true); setFormError(null);
    try {
      const res = await fetch("/api/project-contacts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, contact_id: editId }),
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error || t.linkFailed); }
      const created: ProjectLink = await res.json();
      setLinks((prev) => [...prev, created]);
    } catch (e) { setFormError(e instanceof Error ? e.message : t.unknownError); }
    finally { setAddingLink(false); }
  }

  async function patchProjectLink(id: number, patch: Partial<Pick<ProjectLink, "roles">>) {
    setLinks((prev) => prev.map((l) => l.id === id ? { ...l, ...patch } : l));
    const res = await fetch("/api/project-contacts", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...patch }),
    });
    if (!res.ok) { const err = await res.json().catch(() => ({})); setFormError(err.error || t.updateLinkFailed); }
  }

  async function removeProjectLink(id: number) {
    if (!await confirm({ message: t.deleteConfirm })) return;
    const res = await fetch(`/api/project-contacts?id=${id}`, { method: "DELETE" });
    if (!res.ok) { setFormError(t.removeLinkFailed); return; }
    setLinks((prev) => prev.filter((l) => l.id !== id));
  }

  // Project links for the contact being edited, and the projects available to
  // link (same partner org, not already linked).
  const editLinks = editId != null ? links.filter((l) => l.contact_id === editId) : [];
  const editPartnerId = partnerId ? Number(partnerId) : null;
  const projectComboItems: ComboboxItem[] = projects
    .filter((p) => editPartnerId == null || p.partner_id === editPartnerId)
    .filter((p) => !editLinks.some((l) => l.project_id === p.id))
    .map((p) => ({ id: p.id, label: p.short_name || p.project_title }));

  // Search across name / job_title / email / partner name.
  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) =>
      [c.name, c.organization, c.job_title, c.email, c.partner_short_name, c.partner_long_name]
        .some((v) => v?.toLowerCase().includes(q))
    );
  }, [contacts, search]);

  // One group per partner (contacts already arrive ordered by partner).
  const groups: { partnerId: number; label: string; rows: PartnerContact[] }[] = [];
  for (const c of filteredContacts) {
    let g = groups.find((x) => x.partnerId === c.partner_id);
    if (!g) {
      g = { partnerId: c.partner_id, label: shortName(c.partner_short_name) || c.partner_long_name || "—", rows: [] };
      groups.push(g);
    }
    g.rows.push(c);
  }

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={t.title} description={t.description}>
        {!showForm && (
          <Button size="sm" onClick={() => { resetForm(); setShowForm(true); }} disabled={partners.length === 0}>
            <Plus className="size-3.5" /> {t.addButton}
          </Button>
        )}
      </PageHeader>

      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder={t.searchPlaceholder} />
      </FilterBar>

      <div className="flex-1 overflow-auto px-8 py-6">
        {error && <ErrorBanner message={error} />}

        {showForm && (
          <FormShell
            title={editId ? t.editTitle : t.newTitle}
            onClose={resetForm}
            error={formError}
            saving={saving}
            editMode={!!editId}
            onCancel={resetForm}
            onSubmit={handleSubmit}
          >
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Field label={t.fieldPartner} required>
                <Select value={partnerId} onValueChange={setPartnerId} disabled={!!editId}>
                  <SelectTrigger className={cn("w-full", showErrors && !partnerId && ERR_INPUT)}><SelectValue placeholder={t.selectPartner} /></SelectTrigger>
                  <SelectContent>
                    {partners.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>
                        {p.short_name ? `${shortName(p.short_name)} — ${p.long_name || shortName(p.short_name)}` : (p.long_name || "—")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={t.fieldName} required>
                <Input value={name} className={cn(showErrors && !name.trim() && ERR_INPUT)} onChange={(e) => setName(e.target.value)} placeholder={labels.common.placeholders.fullName} />
              </Field>
              <Field label={t.fieldOrganization} required>
                <Input value={organization} className={cn(showErrors && !organization.trim() && ERR_INPUT)} onChange={(e) => setOrganization(e.target.value)} placeholder={t.organizationPlaceholder} />
              </Field>
              <Field label={t.fieldJobTitle} required>
                <Input value={jobTitle} className={cn(showErrors && !jobTitle.trim() && ERR_INPUT)} onChange={(e) => setJobTitle(e.target.value)} placeholder={t.jobTitlePlaceholder} />
              </Field>
              <Field label={t.fieldEmail} required>
                <Input value={email} className={cn(showErrors && !email.trim() && ERR_INPUT)} onChange={(e) => setEmail(e.target.value)} placeholder={t.emailPlaceholder} type="email" />
              </Field>
            </div>

            {editId != null && (
              <div className="mt-6 border-t pt-5 space-y-3">
                <h4 className="t-heading-sub">{t.linkedProjects}</h4>
                <div className="max-w-xl">
                  <Combobox
                    items={projectComboItems}
                    placeholder={t.linkProjectPlaceholder}
                    onSelect={(it) => addProjectLink(it.id)}
                    busy={addingLink}
                  />
                </div>
                {editLinks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t.noLinkedProjects}</p>
                ) : (
                  <div className="rounded-lg border overflow-hidden">
                    <Table className="table-fixed">
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t.colProject}</TableHead>
                          <TableHead className="w-[40%]">{g.columns.roles}</TableHead>
                          <TableHead className="w-12" />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {editLinks.map((l) => (
                          <TableRow key={l.id}>
                            <TableCell className={cn(WRAP, "font-medium")}>{l.project_short_name || l.project_title}</TableCell>
                            <TableCell>
                              <MultiSelect
                                staticItems={CONTACT_ROLES}
                                value={l.roles?.split("|").filter(Boolean) ?? []}
                                onChange={(v) => patchProjectLink(l.id, { roles: v.length ? v.join("|") : null })}
                                placeholder={t.noRoles}
                                triggerDisplay="text"
                                wrapText
                                className="h-auto min-h-8 py-1 text-left text-sm"
                              />
                            </TableCell>
                            <TableCell className="text-right">
                              <button
                                onClick={() => removeProjectLink(l.id)}
                                className="text-muted-foreground hover:text-destructive transition-colors"
                                aria-label="Remove project link"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            )}
          </FormShell>
        )}

        {loading ? (
          <LoadingState />
        ) : contacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <Contact className="size-8 opacity-30" />
            <p className="text-sm">
              {partners.length === 0 ? t.emptyNoPartners : t.empty}
            </p>
          </div>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <Contact className="size-8 opacity-30" />
            <p className="text-sm">{t.emptySearch}</p>
          </div>
        ) : (
          <div className="rounded-lg border overflow-hidden">
            <Table className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[16%]">{t.colName}</TableHead>
                  <TableHead className="w-[18%]">{t.colOrganization}</TableHead>
                  <TableHead className="w-[16%]">{t.colJobTitle}</TableHead>
                  <TableHead className="w-[18%]">{t.colEmail}</TableHead>
                  <TableHead className="w-[24%]">{t.colProjects}</TableHead>
                  <TableHead className="w-[8%]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.map((g) => {
                  const isCollapsed = collapsed.has(g.partnerId);
                  return (
                    <Fragment key={g.partnerId}>
                      <TableRow className="border-t-2 hover:bg-transparent">
                        <TableCell colSpan={6} className="bg-muted/50 p-0">
                          <button
                            type="button"
                            onClick={() => toggleGroup(g.partnerId)}
                            className="flex w-full items-center gap-2 px-4 py-2 text-left hover:bg-muted transition-colors"
                          >
                            {isCollapsed
                              ? <ChevronRight className="size-4 text-muted-foreground shrink-0" />
                              : <ChevronDown className="size-4 text-muted-foreground shrink-0" />}
                            <span className="text-sm font-bold">{g.label}</span>
                            <span className="text-xs text-muted-foreground">{g.rows.length} {g.rows.length === 1 ? t.contactOne : t.contactOther}</span>
                          </button>
                        </TableCell>
                      </TableRow>
                      {!isCollapsed && g.rows.map((c) => (
                        <TableRow key={c.id}>
                          <TableCell className={cn(WRAP, "font-medium")}>{c.name}</TableCell>
                          <TableCell className={cn(WRAP, "text-muted-foreground text-xs")}>{c.organization || <Dash />}</TableCell>
                          <TableCell className={cn(WRAP, "text-muted-foreground text-xs")}>{c.job_title || <Dash />}</TableCell>
                          <TableCell className={cn(WRAP, "text-muted-foreground text-xs")}>
                            {c.email ? <a href={`mailto:${c.email}`} className={LINK_CLASS}>{c.email}</a> : <Dash />}
                          </TableCell>
                          <TableCell className={WRAP}>
                            {(() => {
                              const cl = links.filter((l) => l.contact_id === c.id);
                              if (cl.length === 0) return <Dash />;
                              return (
                                <div className="flex flex-wrap gap-1">
                                  {cl.map((l) => (
                                    <Hint key={l.id} label={l.roles ?? undefined}>
                                      <Badge variant="outline" className="h-auto max-w-full whitespace-normal break-words text-left text-xs font-normal">
                                        {l.project_short_name || l.project_title}
                                      </Badge>
                                    </Hint>
                                  ))}
                                </div>
                              );
                            })()}
                          </TableCell>
                          <TableCell>
                            <RowActions onEdit={() => startEdit(c)} onDelete={() => handleDelete(c.id)} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
