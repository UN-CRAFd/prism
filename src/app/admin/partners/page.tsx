"use client";

export const dynamic = "force-dynamic";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { StatusChangeDialog } from "@/components/ui/status-change-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Plus, Building2, ExternalLink, Check, X, Copy, Link2, Eye } from "lucide-react";
import { ShareLinkDialog } from "@/components/ui/share-link-dialog";
import {
  Dash, Field, ViewToggle, LoadingState, ErrorBanner, FormShell, RowActions, PageHeader, HoverActions,
  FilterBar, SearchInput, SortSelect, sortBy, type SortDir,
} from "@/components/admin/shared";
import { projectSlug, shortName as displayShortName, LINK_CLASS, cn } from "@/lib/utils";
import { Hint } from "@/components/ui/hint";
import labels from "@/lib/labels";

// -- Types ------------------------------------------------------------------

interface Partner {
  id: number;
  short_name: string | null;
  long_name: string | null;
  organization_website: string | null;
  mail_account: string | null;
  created_at: string;
  projects: { id: number; project_title: string; short_name: string | null }[];
  /** Locked after too many wrong passwords; "Reset password" unlocks it. */
  locked?: boolean;
}


// A project tag that wraps inside its card/cell (max two lines, then "…"); the full title is the tooltip.
function ProjectTag({ title, label, onOpen }: { title: string; label: string; onOpen: () => void }) {
  return (
    <Hint label={title}>
      <Badge
        variant="secondary"
        className="h-auto max-w-full min-w-0 cursor-pointer whitespace-normal break-words text-left text-xs font-normal transition-colors hover:bg-secondary/80"
        onClick={(e) => { e.stopPropagation(); onOpen(); }}
      >
        <span className="line-clamp-2 min-w-0">{label}</span>
      </Badge>
    </Hint>
  );
}

function LockedBadge() {
  return (
    <Hint label={labels.adminPagesPartners.lockedHint}>
      <span
        className="inline-flex items-center rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-700"
      >
        {labels.adminPagesPartners.locked}
      </span>
    </Hint>
  );
}

// -- Validation -------------------------------------------------------------

function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

function isValidWebsite(v: string): boolean {
  const s = v.trim();
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return !!u.hostname && u.hostname.includes(".");
  } catch {
    return false;
  }
}

// Input wrapper that shows a green check / red cross once the field has a value,
// reflecting whether it passes `validate`.
function ValidatedField({
  value,
  validate,
  children,
}: {
  value: string;
  validate: (v: string) => boolean;
  children: React.ReactNode;
}) {
  const show = value.trim().length > 0;
  const valid = show && validate(value);
  return (
    <div className="relative">
      {children}
      {show && (
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
          {valid
            ? <Check className="size-4 text-green-600" />
            : <X className="size-4 text-destructive" />}
        </span>
      )}
    </div>
  );
}

// -- Sub-components ---------------------------------------------------------

function PartnerLogo({ shortName }: { shortName: string | null }) {
  const [extension, setExtension] = useState<"webp" | "png" | "none">("webp");

  if (!shortName || extension === "none") {
    return <Building2 className="size-10 text-muted-foreground/40" />;
  }

  return (
    <img
      src={`/logos/${shortName.toLowerCase()}.${extension}`}
      alt={displayShortName(shortName)}
      className="w-full h-auto object-contain max-h-16"
      onError={() => {
        if (extension === "webp") {
          setExtension("png");
        } else {
          setExtension("none");
        }
      }}
    />
  );
}

// -- Page -------------------------------------------------------------------

export default function PartnersPage() {
  const router = useRouter();
  const [partners, setPartners] = useState<Partner[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "grid">("grid");
  const [search, setSearch] = useState("");

  // Sort state. Default: alphabetical by organization name.
  type SortKey = "long_name" | "short_name" | "mail_account" | "projects" | "created_at";
  const [sortKey, setSortKey] = useState<SortKey>("long_name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [shortName, setShortName] = useState("");
  const [longName, setLongName] = useState("");
  const [website, setWebsite] = useState("");
  const [mail, setMail] = useState("");

  const [shareDialog, setShareDialog] = useState<{ link: string; error: string | null } | null>(null);
  const [setupLink, setSetupLink] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/partners");
      if (!res.ok) throw new Error(labels.adminPagesPartners.fetchFailed);
      setPartners(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.adminPagesPartners.unknownError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Search across short/long name, email, and linked project names.
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return partners;
    return partners.filter((p) =>
      [p.short_name, p.long_name, p.mail_account, ...p.projects.map((pr) => pr.short_name || pr.project_title)]
        .some((v) => v?.toLowerCase().includes(q))
    );
  }, [partners, search]);

  // Then sort the search results by the chosen key/direction.
  const filtered = useMemo(
    () =>
      sortBy(
        searched,
        (p) =>
          sortKey === "projects" ? p.projects.length : (p[sortKey] as string | null),
        sortDir
      ),
    [searched, sortKey, sortDir]
  );

  function resetForm() {
    setShortName(""); setLongName(""); setWebsite(""); setMail("");
    setEditId(null); setShowForm(false); setFormError(null);
  }

  function openProjectDoc(projectTitle: string, projectShortName: string | null) {
    const slug = projectSlug(projectShortName, projectTitle);
    router.push(`/admin/prodoc-editor/${slug}/general`);
  }

  function startEdit(p: Partner) {
    setShortName(p.short_name || "");
    setLongName(p.long_name || "");
    setWebsite(p.organization_website || "");
    setMail(p.mail_account || "");
    setEditId(p.id); setShowForm(true); setFormError(null);
  }

  async function handleCopySetupLink(partnerId: number) {
    try {
      const res = await fetch("/api/auth/magic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partnerId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || labels.adminPagesPartners.createLinkFailed);
      }
      const { token } = await res.json();
      const link = `${window.location.origin}/m/${token}`;
      await navigator.clipboard.writeText(link);
      setShareDialog({ link, error: null });
    } catch (e) {
      setShareDialog({ link: "", error: e instanceof Error ? e.message : labels.adminPagesPartners.createSetupLinkFailed });
    }
  }

  async function handleSubmit() {
    if (!shortName.trim() || !longName.trim()) { setFormError(labels.adminPagesPartners.namesRequired); return; }
    if (mail.trim() && !isValidEmail(mail)) { setFormError(labels.adminPagesPartners.invalidEmail); return; }
    if (website.trim() && !isValidWebsite(website)) { setFormError(labels.adminPagesPartners.invalidWebsite); return; }
    setSaving(true); setFormError(null);
    const isNew = !editId;
    try {
      const body = {
        short_name: shortName.trim(),
        long_name: longName.trim(),
        organization_website: website.trim() || null,
        mail_account: mail.trim() || null,
      };
      const res = await fetch(
        editId ? `/api/partners/${editId}` : "/api/partners",
        { method: editId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      );
      if (!res.ok) { const err = await res.json(); throw new Error(err.error || labels.adminPagesPartners.saveFailed); }
      const created = await res.json();
      resetForm(); load();
      if (isNew && created?.id) {
        try {
          const mlRes = await fetch("/api/auth/magic", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ partnerId: created.id }),
          });
          if (mlRes.ok) {
            const { token } = await mlRes.json();
            setSetupLink(`${window.location.origin}/m/${token}`);
          }
        } catch { /* setup link is optional; don't block */ }
      }
    } catch (e) { setFormError(e instanceof Error ? e.message : labels.adminPagesPartners.unknownError); }
    finally { setSaving(false); }
  }

  const confirm = useConfirm();

  const [pendingDelete, setPendingDelete] = useState<{ id: number; name: string } | null>(null);

  function handleDelete(id: number) {
    const p = partners.find((x) => x.id === id);
    setPendingDelete({ id, name: p?.long_name || p?.short_name || labels.adminPagesPartners.thisPartner });
  }

  async function applyDelete({ actorName, reason }: { actorName: string; reason: string }) {
    if (!pendingDelete) return;
    const { id } = pendingDelete;
    setPendingDelete(null);
    const res = await fetch(`/api/partners/${id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor_name: actorName, reason: reason || null }),
    });
    if (!res.ok) { const err = await res.json(); alert(err.error || labels.adminPagesPartners.deleteFailed); return; }
    load();
  }

  async function handleResetPassword(id: number) {
    if (!await confirm({
      title: labels.adminPagesPartners.resetConfirmTitle,
      message: labels.adminPagesPartners.resetConfirmMessage,
      variant: "destructive",
      confirmLabel: labels.adminPagesPartners.resetConfirmButton,
    })) return;
    const res = await fetch(`/api/partners/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reset_password: true }),
    });
    if (!res.ok) {
      const err = await res.json();
      setFormError(err.error || labels.adminPagesPartners.resetFailed);
      return;
    }
    resetForm();
    load();
    await confirm({
      title: labels.adminPagesPartners.resetDoneTitle,
      message: labels.adminPagesPartners.resetDoneMessage,
      acknowledgement: true,
    });
  }

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={labels.adminPagesPartners.title} description={labels.adminPagesPartners.description}>
        <ViewToggle view={view} onChange={setView} />
        {!showForm && (
          <Button size="sm" onClick={() => { resetForm(); setShowForm(true); }}>
            <Plus className="size-3.5" /> {labels.adminPagesPartners.addPartner}
          </Button>
        )}
      </PageHeader>

      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder={labels.adminPagesPartners.searchPlaceholder} />
        <SortSelect
          value={sortKey}
          dir={sortDir}
          onChange={setSortKey}
          onDirChange={setSortDir}
          options={[
            { value: "long_name", label: labels.adminPagesPartners.sort.name },
            { value: "short_name", label: labels.adminPagesPartners.sort.shortName },
            { value: "mail_account", label: labels.adminPagesPartners.sort.email },
            { value: "projects", label: labels.adminPagesPartners.sort.projects },
            { value: "created_at", label: labels.adminPagesPartners.sort.dateAdded },
          ]}
        />
      </FilterBar>

      <div className="flex-1 overflow-auto px-8 py-6">
        {error && <ErrorBanner message={error} />}

        {showForm && (
          <FormShell
            title={editId ? labels.adminPagesPartners.editPartner : labels.adminPagesPartners.newPartner}
            onClose={resetForm}
            error={formError}
            saving={saving}
            editMode={!!editId}
            onCancel={resetForm}
            onSubmit={handleSubmit}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <Field label={labels.adminPagesPartners.form.shortName} required hint={labels.adminPagesPartners.form.shortNameHint}>
                <Input value={shortName} onChange={(e) => setShortName(e.target.value.replace(/\s/g, ""))} placeholder={labels.adminPagesPartners.form.shortNamePlaceholder} />
              </Field>
              <Field label={labels.adminPagesPartners.form.longName} required>
                <Input value={longName} onChange={(e) => setLongName(e.target.value)} placeholder={labels.adminPagesPartners.form.longNamePlaceholder} />
              </Field>
              <Field label={labels.adminPagesPartners.form.website}>
                <ValidatedField value={website} validate={isValidWebsite}>
                  <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder={labels.common.placeholders.url} className="pr-9" />
                </ValidatedField>
              </Field>
              <Field label={labels.adminPagesPartners.form.email}>
                <ValidatedField value={mail} validate={isValidEmail}>
                  <Input value={mail} onChange={(e) => setMail(e.target.value)} placeholder={labels.adminPagesPartners.form.emailPlaceholder} type="email" autoComplete="off" className="pr-9" />
                </ValidatedField>
              </Field>
              {editId && (
                <Field label={labels.adminPagesPartners.form.password}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => handleResetPassword(editId)}
                  >
                    {labels.adminPagesPartners.form.resetPassword}
                  </Button>
                </Field>
              )}
            </div>
          </FormShell>
        )}

        {loading ? (
          <LoadingState />
        ) : partners.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <Building2 className="size-8 opacity-30" />
            <p className="text-sm">{labels.adminPagesPartners.emptyNone}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <Building2 className="size-8 opacity-30" />
            <p className="text-sm">{labels.adminPagesPartners.emptySearch}</p>
          </div>
        ) : view === "list" ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{labels.adminPagesPartners.columns.short}</TableHead>
                <TableHead>{labels.adminPagesPartners.columns.longName}</TableHead>
                <TableHead>{labels.adminPagesPartners.columns.email}</TableHead>
                <TableHead>{labels.adminPagesPartners.columns.website}</TableHead>
                <TableHead>{labels.adminPagesPartners.columns.projects}</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5">
                      {p.short_name
                        ? <Badge variant="outline" className="text-xs font-semibold">{displayShortName(p.short_name)}</Badge>
                        : <Dash />}
                      {p.locked && <LockedBadge />}
                    </span>
                  </TableCell>
                  <TableCell className="font-medium whitespace-normal break-words max-w-[22rem]">
                    {p.long_name ? <Hint label={p.long_name}><span>{p.long_name}</span></Hint> : <Dash />}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">{p.mail_account || <Dash />}</TableCell>
                  <TableCell>
                    {p.organization_website
                      ? <a href={p.organization_website} target="_blank" rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className={cn("inline-flex items-center gap-1 text-xs", LINK_CLASS)}>
                          {labels.adminPagesPartners.link} <ExternalLink className="size-3" />
                        </a>
                      : <Dash />}
                  </TableCell>
                  <TableCell className="whitespace-normal max-w-[28rem]">
                    {p.projects.length > 0
                      ? <div className="flex flex-wrap gap-1">
                          {p.projects.map((pr) => (
                            <ProjectTag key={pr.id} title={pr.project_title} label={pr.short_name || pr.project_title} onOpen={() => openProjectDoc(pr.project_title, pr.short_name)} />
                          ))}
                        </div>
                      : <Dash />}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Hint label={labels.adminPagesPartners.previewAsPartner}>
                        <button aria-label="Preview as partner"
                          type="button"
                          onClick={(e) => { e.stopPropagation(); router.push(`/admin/partners/${p.id}/preview`); }}
                          className="p-1 rounded text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <Eye className="size-4" />
                        </button>
                      </Hint>
                      <Hint label={labels.adminPagesPartners.copySetupLink}>
                        <button aria-label="Copy setup link"
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleCopySetupLink(p.id); }}
                          className="p-1 rounded text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <Link2 className="size-4" />
                        </button>
                      </Hint>
                      <RowActions onEdit={() => startEdit(p)} onDelete={() => handleDelete(p.id)} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((p) => (
              <div key={p.id} className="group rounded-xl border bg-card flex transition-colors hover:bg-muted/30 cursor-pointer overflow-hidden" onClick={() => router.push(`/admin/projects?partner=${p.id}`)}>
                <div className="bg-muted w-24 flex-shrink-0 flex items-center justify-center p-3">
                  <PartnerLogo shortName={p.short_name} />
                </div>
                <div className="flex-1 min-w-0 flex flex-col gap-2 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <Hint label={p.long_name ?? undefined}>
                        <p className="text-base font-semibold leading-snug line-clamp-2 break-words">{p.long_name || "—"}</p>
                      </Hint>
                      {p.locked && <div className="mt-1"><LockedBadge /></div>}
                    </div>
                    <div className="flex items-center gap-1">
                      <Hint label={labels.adminPagesPartners.previewAsPartner}>
                        <button aria-label="Preview as partner"
                          type="button"
                          onClick={(e) => { e.stopPropagation(); router.push(`/admin/partners/${p.id}/preview`); }}
                          className="opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded text-muted-foreground hover:text-foreground"
                        >
                          <Eye className="size-4" />
                        </button>
                      </Hint>
                      <Hint label={labels.adminPagesPartners.copySetupLink}>
                        <button aria-label="Copy setup link"
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleCopySetupLink(p.id); }}
                          className="opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded text-muted-foreground hover:text-foreground"
                        >
                          <Link2 className="size-4" />
                        </button>
                      </Hint>
                      <HoverActions onEdit={() => startEdit(p)} onDelete={() => handleDelete(p.id)} />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                    {p.organization_website && (
                      <a href={p.organization_website} target="_blank" rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                        className={cn("inline-flex items-center gap-1.5 w-fit", LINK_CLASS)}>
                        <ExternalLink className="size-3" />
                        {labels.adminPagesPartners.website}
                      </a>
                    )}
                  </div>
                  {p.projects.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {p.projects.map((pr) => (
                        <ProjectTag key={pr.id} title={pr.project_title} label={pr.short_name || pr.project_title} onOpen={() => openProjectDoc(pr.project_title, pr.short_name)} />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

    {shareDialog && (
      <ShareLinkDialog
        link={shareDialog.link}
        error={shareDialog.error}
        onClose={() => setShareDialog(null)}
      />
    )}

    {setupLink && (
      <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => setSetupLink(null)}>
        <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
        <div
          className="relative z-10 w-full max-w-sm mx-4 rounded-xl border border-border bg-card shadow-2xl p-6 space-y-4"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="text-sm font-semibold">{labels.adminPagesPartners.setupLinkTitle}</p>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {labels.adminPagesPartners.setupLinkBody}
          </p>
          <input
            readOnly
            value={setupLink}
            className="w-full rounded border border-border bg-muted px-3 py-1.5 text-xs font-mono text-muted-foreground select-all"
            onClick={(e) => (e.target as HTMLInputElement).select()}
          />
          <SetupLinkCopyButton link={setupLink} onClose={() => setSetupLink(null)} />
        </div>
      </div>
    )}
      <StatusChangeDialog
        open={pendingDelete !== null}
        title={labels.adminPagesPartners.deleteTitle.replace("{name}", pendingDelete?.name ?? "")}
        confirmLabel={labels.adminPagesPartners.deleteButton}
        destructive
        deleteItemType="partner"
        requireName
        reasonPlaceholder={labels.adminPagesPartners.deleteReasonPlaceholder}
        fromStatus={"Partner"}
        toStatus="Deleted"
        onCancel={() => setPendingDelete(null)}
        onConfirm={applyDelete}
      />
    </div>
  );
}

function SetupLinkCopyButton({ link, onClose }: { link: string; onClose: () => void }) {
  const [justCopied, setJustCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(link).then(() => {
      setJustCopied(true);
      setTimeout(() => setJustCopied(false), 2000);
    });
  }
  return (
    <div className="flex justify-end gap-2 pt-1">
      <Button variant="outline" size="sm" onClick={copy} className="gap-1.5">
        {justCopied ? <Check className="size-3" /> : <Copy className="size-3" />}
        {justCopied ? labels.adminPagesPartners.copied : labels.adminPagesPartners.copy}
      </Button>
      <Button variant="outline" size="sm" onClick={onClose}>{labels.adminPagesPartners.close}</Button>
    </div>
  );
}
