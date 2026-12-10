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

const LOCKED_HINT =
  "Locked after 5 wrong passwords. Edit the partner, click \"Reset password\", then send them the setup link.";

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
    <Hint label={LOCKED_HINT}>
      <span
        className="inline-flex items-center rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-700"
      >
        Locked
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
      if (!res.ok) throw new Error("Failed to fetch partners");
      setPartners(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unknown error");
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
        throw new Error(data.error || "Failed to create link");
      }
      const { token } = await res.json();
      const link = `${window.location.origin}/m/${token}`;
      await navigator.clipboard.writeText(link);
      setShareDialog({ link, error: null });
    } catch (e) {
      setShareDialog({ link: "", error: e instanceof Error ? e.message : "Failed to create setup link" });
    }
  }

  async function handleSubmit() {
    if (!shortName.trim() || !longName.trim()) { setFormError("Short name and long name are required"); return; }
    if (mail.trim() && !isValidEmail(mail)) { setFormError("Please enter a valid email address"); return; }
    if (website.trim() && !isValidWebsite(website)) { setFormError("Please enter a valid website URL"); return; }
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
      if (!res.ok) { const err = await res.json(); throw new Error(err.error || "Failed to save"); }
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
    } catch (e) { setFormError(e instanceof Error ? e.message : "Unknown error"); }
    finally { setSaving(false); }
  }

  const confirm = useConfirm();

  const [pendingDelete, setPendingDelete] = useState<{ id: number; name: string } | null>(null);

  function handleDelete(id: number) {
    const p = partners.find((x) => x.id === id);
    setPendingDelete({ id, name: p?.long_name || p?.short_name || "this partner" });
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
    if (!res.ok) { const err = await res.json(); alert(err.error || "Failed to delete"); return; }
    load();
  }

  async function handleResetPassword(id: number) {
    if (!await confirm({
      title: "Reset this partner's password?",
      message: "The partner will set a new password using a new setup link. You can copy the setup link from this page. If the account was locked after too many wrong passwords, this also unlocks it. Anyone already signed in stays signed in until their session ends.",
      variant: "destructive",
      confirmLabel: "Reset",
    })) return;
    const res = await fetch(`/api/partners/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reset_password: true }),
    });
    if (!res.ok) {
      const err = await res.json();
      setFormError(err.error || "Failed to reset password");
      return;
    }
    resetForm();
    load();
    await confirm({
      title: "Password reset",
      message: "Copy the setup link from this page and send it to the partner so they can set a new password. Anyone already signed in stays signed in until their session ends.",
      acknowledgement: true,
    });
  }

  return (
    <div className="flex flex-col h-full">
      <PageHeader title="Partners" description="Manage partner organizations">
        <ViewToggle view={view} onChange={setView} />
        {!showForm && (
          <Button size="sm" onClick={() => { resetForm(); setShowForm(true); }}>
            <Plus className="size-3.5" /> Add partner
          </Button>
        )}
      </PageHeader>

      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder="Search partners by name, email, or project." />
        <SortSelect
          value={sortKey}
          dir={sortDir}
          onChange={setSortKey}
          onDirChange={setSortDir}
          options={[
            { value: "long_name", label: "Name" },
            { value: "short_name", label: "Short name" },
            { value: "mail_account", label: "Email" },
            { value: "projects", label: "Projects" },
            { value: "created_at", label: "Date added" },
          ]}
        />
      </FilterBar>

      <div className="flex-1 overflow-auto px-8 py-6">
        {error && <ErrorBanner message={error} />}

        {showForm && (
          <FormShell
            title={editId ? "Edit partner" : "New partner"}
            onClose={resetForm}
            error={formError}
            saving={saving}
            editMode={!!editId}
            onCancel={resetForm}
            onSubmit={handleSubmit}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <Field label="Short name" required hint="Also used as the partner's login username.">
                <Input value={shortName} onChange={(e) => setShortName(e.target.value.replace(/\s/g, ""))} placeholder="Acronym" />
              </Field>
              <Field label="Long name" required>
                <Input value={longName} onChange={(e) => setLongName(e.target.value)} placeholder="Full organization name" />
              </Field>
              <Field label="Website">
                <ValidatedField value={website} validate={isValidWebsite}>
                  <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="Provide link." className="pr-9" />
                </ValidatedField>
              </Field>
              <Field label="Email account">
                <ValidatedField value={mail} validate={isValidEmail}>
                  <Input value={mail} onChange={(e) => setMail(e.target.value)} placeholder="name@example.org" type="email" autoComplete="off" className="pr-9" />
                </ValidatedField>
              </Field>
              {editId && (
                <Field label="Password">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => handleResetPassword(editId)}
                  >
                    Reset password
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
            <p className="text-sm">No partners yet.</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
            <Building2 className="size-8 opacity-30" />
            <p className="text-sm">No partners match your search.</p>
          </div>
        ) : view === "list" ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Short</TableHead>
                <TableHead>Long name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Website</TableHead>
                <TableHead>Projects</TableHead>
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
                          Link <ExternalLink className="size-3" />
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
                      <Hint label="Preview as partner">
                        <button aria-label="Preview as partner"
                          type="button"
                          onClick={(e) => { e.stopPropagation(); router.push(`/admin/partners/${p.id}/preview`); }}
                          className="p-1 rounded text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <Eye className="size-4" />
                        </button>
                      </Hint>
                      <Hint label="Copy setup link">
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
                      <Hint label="Preview as partner">
                        <button aria-label="Preview as partner"
                          type="button"
                          onClick={(e) => { e.stopPropagation(); router.push(`/admin/partners/${p.id}/preview`); }}
                          className="opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded text-muted-foreground hover:text-foreground"
                        >
                          <Eye className="size-4" />
                        </button>
                      </Hint>
                      <Hint label="Copy setup link">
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
                        Website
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
          <p className="text-sm font-semibold">Setup link ready</p>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Send this link to the partner so they can set their password. It expires in 7 days.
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
        title={`Delete partner "${pendingDelete?.name ?? ""}"?`}
        confirmLabel="Delete"
        destructive
        deleteItemType="partner"
        requireName
        reasonPlaceholder="Why is this being deleted? (optional)"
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
        {justCopied ? "Copied" : "Copy"}
      </Button>
      <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
    </div>
  );
}
