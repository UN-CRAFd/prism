"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useMemo, useState } from "react";
import { editorTabFor } from "@/lib/report-sections";
import { useRouter } from "next/navigation";
import {
  MessageSquare, ArrowRight, Pencil, Check, X, RotateCcw, Loader2, Send, CheckCircle2, Archive, Trash2,
  ChevronRight, FolderKanban, Building2, FileText, CircleDot,
} from "lucide-react";
import { cn, projectSlug, shortName } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { PageHeader, LoadingState, ErrorBanner, FilterBar, FilterMultiSelect, ResultCount } from "@/components/admin/shared";
import { reportStatusStyle } from "@/lib/reports";
import { documentStatusLabel } from "@/lib/status-label";
import { CommentContextBadges } from "@/components/comment-context-badges";
import { toDisplayHtml, richTextLength } from "@/lib/richtext";
import labels from "@/lib/labels";
import { Hint } from "@/components/ui/hint";

interface AdminComment {
  id: number;
  report_id: number;
  section: string;
  item_id: number | null;
  body: string;
  resolved: boolean;           // CRAF'd-side confirmation
  partner_addressed: boolean;  // partner-side confirmation
  created_at: string;
  year: number;
  report_type: "annual" | "final" | null;
  data_type: "report" | "prodoc" | "update";
  doc_status?: string | null;
  project_title: string;
  project_short_name: string | null;
  partner_short_name: string | null;
  item_label: string | null;
}

// Which document a comment sits on: the filter's "Document" values.
function docTypeOf(c: AdminComment): "prodoc" | "annual" | "final" | "update" {
  if (c.data_type === "prodoc") return "prodoc";
  if (c.data_type === "update") return "update";
  return c.report_type === "final" ? "final" : "annual";
}
const commentStatusOf = (c: AdminComment): "completed" | "sent" | "resolved" =>
  c.resolved ? "resolved" : c.partner_addressed ? "completed" : "sent";

function toSlug(c: AdminComment): string {
  return projectSlug(c.project_short_name, c.project_title);
}

// Edit box: same rich-text setup as the comment popover (bold / italic / underline
// / link, plain-text paste, Cmd/Ctrl+Enter to save). It keeps its own draft so
// typing doesn't re-render the page — the cards below are components defined
// inside the page, and a page re-render per keystroke would remount the editor.
function CommentEditBox({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial: string;
  busy: boolean;
  onSave: (body: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const blank = richTextLength(value.trim()) === 0;
  const save = () => { if (!blank) onSave(value); };
  return (
    <div
      className="space-y-2"
      onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}
    >
      <RichTextEditor
        value={value}
        onChange={setValue}
        tools={["bold", "italic", "underline", "createLink"]}
        autoFocus
        onSubmit={save}
        className="text-sm [--rte-min-height:72px]"
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onCancel}>{labels.common.cancel}</Button>
        <Button size="sm" onClick={save} disabled={busy || blank}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : labels.adminPagesComments.save}
        </Button>
      </div>
    </div>
  );
}

export default function AdminCommentsPage() {
  const t = labels.adminPagesComments;
  const router = useRouter();
  const confirm = useConfirm();
  const [comments, setComments] = useState<AdminComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filterProject, setFilterProject] = useState<string[]>([]);
  const [filterPartner, setFilterPartner] = useState<string[]>([]);
  const [filterDoc, setFilterDoc] = useState<string[]>([]);
  const [filterStatus, setFilterStatus] = useState<string[]>([]);
  // Folded groups (all open by default).
  const [closed, setClosed] = useState<string[]>([]);
  const toggleGroup = (id: string) => setClosed((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/comments?scope=admin");
      if (!res.ok) throw new Error(labels.adminPagesComments.loadFailed);
      setComments(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.adminPagesComments.unknownError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Single PATCH helper; merges the returned row back into local state.
  async function patch(id: number, fields: Partial<Pick<AdminComment, "body" | "resolved" | "partner_addressed">>) {
    setBusyId(id);
    try {
      const res = await fetch("/api/comments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...fields }),
      });
      if (!res.ok) throw new Error("failed");
      const updated: AdminComment = await res.json();
      setComments((prev) => prev.map((c) => (c.id === id ? { ...c, ...updated } : c)));
    } catch {
      setError(t.updateFailed);
    } finally {
      setBusyId(null);
    }
  }

  // Hard-delete a comment (admin-only). Removes it from every list on success.
  async function handleDelete(c: AdminComment) {
    if (!await confirm({ message: t.deleteConfirm })) return;
    setBusyId(c.id);
    try {
      const res = await fetch(`/api/comments?id=${c.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("failed");
      setComments((prev) => prev.filter((x) => x.id !== c.id));
    } catch {
      setError(t.deleteFailed);
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(c: AdminComment) { setEditingId(c.id); }
  function cancelEdit() { setEditingId(null); }
  async function saveEdit(id: number, raw: string) {
    const body = raw.trim();
    if (richTextLength(body) > 0) await patch(id, { body });
    cancelEdit();
  }

  // Confirm = CRAF'd resolves it (→ Resolved). Deny/Reopen = not
  // addressed → also reset the partner's confirmation so it reappears as
  // outstanding on their side (back to Sent out).
  const confirmAddressed = (c: AdminComment) => patch(c.id, { resolved: true });
  const denyAddressed = (c: AdminComment) => patch(c.id, { resolved: false, partner_addressed: false });
  const reopen = denyAddressed;

  // resolved = CRAF'd confirmed → Resolved. Otherwise split by whether the
  // partner has marked it addressed yet.
  const projectKey = (c: AdminComment) => c.project_short_name ?? c.project_title;
  const filtered = useMemo(() => comments.filter((c) =>
    (filterProject.length === 0 || filterProject.includes(projectKey(c))) &&
    (filterPartner.length === 0 || filterPartner.includes(c.partner_short_name ?? "")) &&
    (filterDoc.length === 0 || filterDoc.includes(docTypeOf(c))) &&
    (filterStatus.length === 0 || filterStatus.includes(commentStatusOf(c)))
  ), [comments, filterProject, filterPartner, filterDoc, filterStatus]);
  const projectOptions = useMemo(
    () => [...new Set(comments.map(projectKey))].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v })),
    [comments]
  );
  const partnerOptions = useMemo(
    () => [...new Set(comments.map((c) => c.partner_short_name).filter((v): v is string => !!v))]
      .sort((a, b) => shortName(a).localeCompare(shortName(b))).map((v) => ({ value: v, label: shortName(v) })),
    [comments]
  );
  const docOptions = (["prodoc", "annual", "final", "update"] as const).map((v) => ({ value: v, label: t.docTypes[v] }));
  const statusOptions = [
    { value: "completed", label: t.completedHeading },
    { value: "sent", label: t.sentOutHeading },
    { value: "resolved", label: t.resolvedHeading },
  ];
  const filtersActive = filterProject.length > 0 || filterPartner.length > 0 || filterDoc.length > 0 || filterStatus.length > 0;
  function clearFilters() { setFilterProject([]); setFilterPartner([]); setFilterDoc([]); setFilterStatus([]); }

  const { completed, sentOut, archived } = useMemo(() => {
    const completed: AdminComment[] = [];
    const sentOut: AdminComment[] = [];
    const archived: AdminComment[] = [];
    for (const c of filtered) {
      if (c.resolved) archived.push(c);
      else if (c.partner_addressed) completed.push(c);
      else sentOut.push(c);
    }
    return { completed, sentOut, archived };
  }, [filtered]);

  function CommentCard({ c }: { c: AdminComment }) {
    const editing = editingId === c.id;
    const busy = busyId === c.id;
    const archived = c.resolved;
    return (
      <div className={cn("rounded-xl border bg-card", archived && "bg-muted/30 opacity-70")}>
        <div className="flex items-start gap-3 p-4">
          <MessageSquare className={cn("size-4 mt-0.5 shrink-0", archived ? "text-muted-foreground/50" : "text-crafd-yellow-900")} />
          <div className="flex-1 min-w-0">
            {editing ? (
              <CommentEditBox initial={c.body} busy={busy} onSave={(body) => saveEdit(c.id, body)} onCancel={cancelEdit} />
            ) : (
              <div className={cn("rich-html text-sm", archived && "line-through text-muted-foreground")} dangerouslySetInnerHTML={{ __html: toDisplayHtml(c.body) }} />
            )}

            <div className={cn("flex items-center justify-between gap-2 mt-2", archived && "opacity-80")}>
              <div className="flex flex-wrap items-center gap-1.5">
              {c.doc_status && (
                <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap", reportStatusStyle(c.doc_status))}>
                  {documentStatusLabel(c.data_type, c.doc_status)}
                </span>
              )}
              <CommentContextBadges
                partner={shortName(c.partner_short_name)}
                reportType={c.report_type}
                year={c.year}
                project={c.project_short_name ?? c.project_title}
                section={c.section}
                itemLabel={c.item_label}
                dataType={c.data_type}
                className="!gap-1"
              />
              </div>
              {/* Confirmation buttons right-aligned */}
              <div className="flex items-center gap-1 shrink-0">
                {archived ? (
                  <Button size="sm" variant="outline" className="h-6 px-2 gap-1 text-xs" onClick={() => reopen(c)} disabled={busy}>
                    {busy ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3" />} {t.reopen}
                  </Button>
                ) : c.partner_addressed ? (
                  <>
                    <Button size="sm" className="h-6 px-2 gap-1 text-xs" onClick={() => confirmAddressed(c)} disabled={busy}>
                      {busy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />} {t.confirm}
                    </Button>
                    <Button size="sm" variant="outline" className="h-6 px-2 gap-1 text-xs" onClick={() => denyAddressed(c)} disabled={busy}>
                      <X className="size-3" /> {t.deny}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          {!editing && (
            <div className="flex items-center gap-1 shrink-0">
              <Hint label={t.editTooltip}>
                <button aria-label="Edit comment text"
                  onClick={() => startEdit(c)}
                  className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                >
                  <Pencil className="size-3.5" />
                </button>
              </Hint>
              <Hint label={c.data_type === "prodoc" ? t.openProdocEditor : t.openReportEditor}>
                <button aria-label={c.data_type === "prodoc" ? "Open in project document editor" : "Open in report editor"}
                  onClick={() => router.push(
                    c.data_type === "prodoc"
                      ? `/admin/prodoc-editor/${toSlug(c)}/${c.section}`
                      : `/admin/report-editor/${toSlug(c)}/${c.year}/${editorTabFor(c.section)}`
                  )}
                  className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                >
                  <ArrowRight className="size-3.5" />
                </button>
              </Hint>
              <Hint label={t.deleteTooltip} disabled>
                <button aria-label="Delete comment"
                  onClick={() => handleDelete(c)}
                  disabled={busy}
                  className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-accent transition-colors disabled:opacity-40"
                >
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                </button>
              </Hint>
            </div>
          )}
        </div>
      </div>
    );
  }

  // A collapsible group: chevron + icon + heading · count, open by default.
  function group(id: string, icon: React.ReactNode, heading: string, sub: string, rows: AdminComment[], emptyText: string) {
    const open = !closed.includes(id);
    return (
      <section className="space-y-3">
        <button
          type="button"
          onClick={() => toggleGroup(id)}
          aria-expanded={open}
          className="flex w-full cursor-pointer items-center gap-2 text-left"
        >
          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
          {icon}
          <h2 className="t-heading-section">{heading} · {rows.length}</h2>
          <span className="text-xs text-muted-foreground">{sub}</span>
        </button>
        <div hidden={!open}>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground px-1">{emptyText}</p>
          ) : (
            <div className="space-y-2.5">{rows.map((c) => <CommentCard key={c.id} c={c} />)}</div>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={t.title} description={t.description} />

      <FilterBar>
        <FilterMultiSelect icon={FolderKanban} label={t.filters.project} value={filterProject} onChange={setFilterProject} allLabel={t.filters.allProjects} width={170} options={projectOptions} />
        <FilterMultiSelect icon={Building2} label={t.filters.partner} value={filterPartner} onChange={setFilterPartner} allLabel={t.filters.allPartners} width={130} options={partnerOptions} />
        <FilterMultiSelect icon={FileText} label={t.filters.document} value={filterDoc} onChange={setFilterDoc} allLabel={t.filters.allDocuments} width={170} options={docOptions} />
        <FilterMultiSelect icon={CircleDot} label={t.filters.status} value={filterStatus} onChange={setFilterStatus} allLabel={t.filters.anyStatus} width={170} options={statusOptions} />
        <ResultCount shown={filtered.length} total={comments.length} noun={t.resultNoun} onClear={filtersActive ? clearFilters : undefined} />
      </FilterBar>

      <div className="flex-1 overflow-auto px-8 py-6 space-y-8">
        {error && <ErrorBanner message={error} />}

        {loading ? (
          <LoadingState />
        ) : comments.length === 0 ? (
          <div className="rounded-lg border border-dashed py-16 text-center text-sm text-muted-foreground">
            {t.empty}
          </div>
        ) : (
          <>
            {filtered.length === 0 ? (
              <div className="rounded-lg border border-dashed py-16 text-center text-sm text-muted-foreground">{t.emptyFiltered}</div>
            ) : (
              <>
                {group("completed", <CheckCircle2 className="size-4 text-green-600" />, t.completedHeading, t.completedSub, completed, t.completedEmpty)}
                {group("sent", <Send className="size-4 text-crafd-yellow-900" />, t.sentOutHeading, t.sentOutSub, sentOut, t.sentOutEmpty)}
                {group("resolved", <Archive className="size-4 text-muted-foreground" />, t.resolvedHeading, t.resolvedSub, archived, t.resolvedEmpty)}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
