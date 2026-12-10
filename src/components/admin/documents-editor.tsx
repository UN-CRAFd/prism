"use client";

import { Notice } from "@/components/ui/notice";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { cn, formatDate, LINK_CLASS } from "@/lib/utils";
import { HEAD_BG, HEAD_COLOR, HEAD_TEXT } from "@/components/report-editor/matrix-table";
import { Loader2, Upload, FileText, Download, Trash2, CircleCheck } from "lucide-react";
import { LoadingState } from "@/components/admin/shared";
import labels from "@/lib/labels";
import { formatInstruction } from "@/lib/format-instruction";
import {
  documentTypes, DOC_ACCEPT, MAX_DOC_MB, isAllowedDocExtension, formatFileSize,
} from "@/lib/documents";
import { Tag } from "@/components/ui/tag";
import { UploadSuccess, useUploadSuccess } from "@/components/ui/upload-status";

// ── Documents / annexes editor ────────────────────────────────────────────────
// Partner-uploaded documents attached to the project document. Each upload has a
// type (fixed list), an optional document date, and the file itself. Files are
// stored in the DB (bytea) — see /api/project-documents. Uploads are capped at
// MAX_DOC_MB. Immediate saves (no autosave): upload/delete hit the API directly.

const d = labels.documents;

interface ProjectDocument {
  id: number;
  project_id: number;
  doc_type: string;
  doc_name: string | null;
  doc_date: string | null;
  file_name: string;
  mime_type: string | null;
  size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
}

export function DocumentsEditor({
  projectId,
  readOnly = false,
}: {
  projectId: number;
  readOnly?: boolean;
}) {
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [documents, setDocuments] = useState<ProjectDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Upload form state.
  const [docType, setDocType] = useState<string>("");
  const [docName, setDocName] = useState<string>("");
  const [docDate, setDocDate] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // "No documents to upload" confirmation — completes the (optional) tab
  // without an upload. Cleared server-side when a document is uploaded.
  const [noDocsConfirmed, setNoDocsConfirmed] = useState(false);
  const [noDocsSaving, setNoDocsSaving] = useState(false);
  const uploadOk = useUploadSuccess();

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(null);
    (async () => {
      try {
        const [res, flagRes] = await Promise.all([
          fetch(`/api/project-documents?project_id=${projectId}`),
          fetch(`/api/project-documents/no-documents?project_id=${projectId}`),
        ]);
        if (!res.ok) throw new Error(d.loadFailed);
        const docs = await res.json();
        const flag = flagRes.ok ? await flagRes.json() : { confirmed: false };
        if (cancelled) return;
        setDocuments(docs);
        setNoDocsConfirmed(flag.confirmed === true);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [projectId]);

  // The sidebar ticks and the Submit gate keep their own completion copies.
  function notifyCompletionChanged() {
    window.dispatchEvent(new Event("prism:completion-changed"));
  }

  async function setNoDocuments(confirmed: boolean) {
    setNoDocsSaving(true); setError(null);
    try {
      const res = await fetch("/api/project-documents/no-documents", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId, confirmed }),
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error || d.noDocumentsSaveFailed); }
      const data = await res.json();
      setNoDocsConfirmed(data.confirmed === true);
      notifyCompletionChanged();
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); }
    finally { setNoDocsSaving(false); }
  }

  function pickFile(f: File | null) {
    setError(null);
    if (f && !isAllowedDocExtension(f.name)) {
      setError(d.errorType);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (f && f.size > MAX_DOC_MB * 1024 * 1024) {
      setError(d.errorSize.replace("{mb}", String(MAX_DOC_MB)));
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFile(f);
  }

  async function handleUpload() {
    if (!docType) { setError(d.errorNoType); return; }
    if (!docName.trim()) { setError(d.errorNoDocName); return; }
    if (!file) { setError(d.errorNoFile); return; }
    setUploading(true); setError(null); uploadOk.clear();
    try {
      const body = new FormData();
      body.append("project_id", String(projectId));
      body.append("doc_type", docType);
      body.append("doc_name", docName.trim());
      if (docDate) body.append("doc_date", docDate);
      body.append("file", file);
      const res = await fetch("/api/project-documents", { method: "POST", body });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error || d.uploadFailed); }
      const created: ProjectDocument = await res.json();
      setDocuments((prev) => [created, ...prev]);
      setNoDocsConfirmed(false); // the upload clears the confirmation server-side
      notifyCompletionChanged();
      // Reset the form for the next upload.
      setDocType(""); setDocName(""); setDocDate(""); setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      uploadOk.flash();
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); }
    finally { setUploading(false); }
  }

  async function handleDelete(doc: ProjectDocument) {
    if (!await confirm({ message: d.deleteConfirm.replace("{name}", doc.file_name), confirmLabel: d.delete, variant: "destructive" })) return;
    setDeletingId(doc.id); setError(null);
    try {
      const res = await fetch(`/api/project-documents?id=${doc.id}`, { method: "DELETE" });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error || d.deleteFailed); }
      setDocuments((prev) => prev.filter((x) => x.id !== doc.id));
      notifyCompletionChanged();
    } catch (e) { setError(e instanceof Error ? e.message : labels.prodocEditor.unknownError); }
    finally { setDeletingId(null); }
  }

  if (loading) return <LoadingState className="py-8" />;

  return (
    <div className="space-y-6">
      <UploadSuccess show={uploadOk.shown} />
      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Notice variant="info">
        {formatInstruction(labels.tabInstructions.documents)}
      </Notice>

      {/* Upload form */}
      {!readOnly && (
        <div className="rounded-xl border bg-card p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Upload className="size-4 text-muted-foreground" />
            <h3 className="t-heading-editor">{d.uploadHeading}</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">{d.columns.type}</label>
              <Select value={docType} onValueChange={setDocType}>
                <SelectTrigger className="w-full"><SelectValue placeholder={d.typePlaceholder} /></SelectTrigger>
                <SelectContent>
                  {documentTypes().map((t) => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">{d.columns.name}</label>
              <Input
                type="text"
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder={d.docNamePlaceholder}
                className="w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">{d.columns.date}</label>
              <DateInput value={docDate} onChange={(v) => setDocDate(v)} className="w-full" />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">{d.columns.file}</label>
              <input
                ref={fileInputRef}
                type="file"
                accept={DOC_ACCEPT}
                onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent text-sm outline-none cursor-pointer file:cursor-pointer file:mr-3 file:h-full file:border-0 file:bg-muted file:px-3 file:text-xs file:font-medium"
              />
            </div>

            <Button onClick={handleUpload} disabled={uploading || !docType || !docName.trim() || !file} className="shrink-0">
              {uploading ? <Loader2 className="size-4 animate-spin" /> : <><Upload className="size-4 mr-1.5" />{d.upload}</>}
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">{d.allowedHint.replace("{mb}", String(MAX_DOC_MB))}</p>
        </div>
      )}

      {/* List of documents */}
      <div className="rounded-xl border bg-card overflow-hidden">
        <div className="flex items-center gap-2 px-6 py-4 border-b">
          <FileText className="size-4 text-muted-foreground" />
          <h3 className="t-heading-editor">{d.listHeading}</h3>
          <span className="text-xs text-muted-foreground">({documents.length})</span>
        </div>

        {documents.length === 0 ? (
          <div className="py-10 flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
            {noDocsConfirmed && readOnly ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-green-700">
                <CircleCheck className="size-4" />{d.noDocumentsConfirmed}
              </span>
            ) : (
              <>
                {!noDocsConfirmed && <span>{d.empty}</span>}
                {!readOnly && (
                  <>
                    {!noDocsConfirmed && <span className="text-xs">{d.optionalNote}</span>}
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-foreground">
                      <input
                        type="checkbox"
                        checked={noDocsConfirmed}
                        disabled={noDocsSaving}
                        onChange={(e) => setNoDocuments(e.target.checked)}
                        className="size-4"
                      />
                      {d.noDocuments}
                      {noDocsSaving && <Loader2 className="size-3.5 animate-spin" />}
                    </label>
                  </>
                )}
              </>
            )}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className={cn("border-b text-left", HEAD_BG)}>
                <th className={cn("px-6 py-3", HEAD_BG, HEAD_COLOR, HEAD_TEXT)}>{d.columns.type}</th>
                <th className={cn("px-4 py-3", HEAD_BG, HEAD_COLOR, HEAD_TEXT)}>{d.columns.name}</th>
                <th className={cn("px-4 py-3 w-32", HEAD_BG, HEAD_COLOR, HEAD_TEXT)}>{d.columns.date}</th>
                <th className={cn("px-4 py-3", HEAD_BG, HEAD_COLOR, HEAD_TEXT)}>{d.columns.file}</th>
                <th className={cn("px-4 py-3 w-24 text-right", HEAD_BG, HEAD_COLOR, HEAD_TEXT)}>{d.columns.size}</th>
                <th className={cn("px-4 py-3 w-40", HEAD_BG, HEAD_COLOR, HEAD_TEXT)}>{d.columns.uploaded}</th>
                <th className={cn("px-4 py-3 w-20 text-right", HEAD_BG, HEAD_COLOR, HEAD_TEXT)}>{d.columns.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {documents.map((doc) => (
                <tr key={doc.id} className="transition-colors hover:bg-muted/20">
                  <td className="px-6 py-3">
                    <Tag>{doc.doc_type}</Tag>
                  </td>
                  <td className="px-4 py-3 font-medium">{doc.doc_name ?? doc.file_name}</td>
                  <td className="px-4 py-3 text-muted-foreground">{doc.doc_date ? formatDate(doc.doc_date) : "—"}</td>
                  <td className="px-4 py-3">
                    <a
                      href={`/api/project-documents/${doc.id}`}
                      className={cn("inline-flex items-center gap-1.5 break-all", LINK_CLASS)}
                    >
                      <Download className="size-3.5 shrink-0" />
                      {doc.file_name}
                    </a>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">{formatFileSize(doc.size_bytes)}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {formatDate(doc.created_at)}
                    {doc.uploaded_by ? <span className="block">{doc.uploaded_by}</span> : null}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {!readOnly && (
                      <button
                        onClick={() => handleDelete(doc)}
                        disabled={deletingId === doc.id}
                        className="text-muted-foreground enabled:hover:text-destructive transition-colors disabled:opacity-40 disabled:cursor-default"
                        aria-label={d.delete}
                      >
                        {deletingId === doc.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
