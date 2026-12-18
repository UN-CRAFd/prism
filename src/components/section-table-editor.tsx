"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Download, Loader2, Plus, Trash2, X } from "lucide-react";
import { LoadingState } from "@/components/admin/shared";
import { MultiSelect } from "@/components/ui/multi-select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { ItemComments } from "@/components/report-editor/comments-context";
import { NoRowsEmptyState } from "@/components/report-editor/no-rows-empty-state";
import { useReadOnly } from "@/components/ui/read-only-context";
import { RequiredMark } from "@/components/ui/required-mark";
import { HEAD_BG, HEAD_COLOR, HEAD_TEXT } from "@/components/report-editor/matrix-table";
import { cn, LINK_CLASS } from "@/lib/utils";
import labels from "@/lib/labels";
import { optionValues } from "@/lib/options";
import { useAutosave, type SaveState } from "@/components/autosave";
import { IMAGE_ACCEPT, MAX_PHOTO_BYTES, MAX_PHOTO_MB, isAllowedImageExtension } from "@/lib/documents";
import { Hint } from "@/components/ui/hint";
import { InfoPopover } from "@/components/ui/info-popover";
import { UploadSuccess, useUploadSuccess } from "@/components/ui/upload-status";
import { WordCounter } from "@/components/ui/word-counter";
import { useWordLimits } from "@/lib/use-word-limits";
import { wordCount } from "@/lib/word-count";

// ─────────────────────────────────────────────────────────────────────────────
// Config-driven editor for the repeatable "list of items under a report" sections
// (key achievements, partnerships, results, lessons learned, external coverage).
// One component + one spec per section replaces five near-identical table blocks.
// Every edit autosaves (debounced); the component reports its save state up via
// onSaveStateChange so the parent can render a single shared indicator.
// ─────────────────────────────────────────────────────────────────────────────

export type SectionFieldType = "input" | "textarea" | "select" | "multiselect" | "searchable" | "links" | "photo" | "testimonial-photos";

// A multiselect cell keeps its picks in the same plain TEXT column a single
// select used, comma-joined — the convention `links` already follows here. That
// keeps the API, the CSV/ZIP export, the PDF and the comment labels working on
// the stored value unchanged, with no migration.
function splitMulti(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}
function joinMulti(values: string[]): string {
  return values.join(", ");
}

// Section-table textareas: the base Textarea already grows vertically, wraps
// long lines and keeps a fixed width. Here we only add the table-specific size
// (a taller floor); the drag handle stays so a box can be pulled taller.
function AutoTextarea(props: React.ComponentProps<typeof Textarea>) {
  const { className, ...rest } = props;
  return (
    <Textarea
      {...rest}
      className={cn("text-sm min-h-[80px]", className)}
    />
  );
}

export interface SectionField {
  key: string;
  header: string;
  remark?: string;
  type: SectionFieldType;
  placeholder?: string;
  options?: readonly string[];
  // "searchable": options-registry key; the user picks from it or types a new name.
  optionKey?: string;
  headClass?: string; // column width utility class
  // Word-limit key (lib/limits.ts): shows a "used/max words" counter under the textarea.
  limitKey?: string;
  // Hold rows back from saving while this field is over its limit (Testimonials only);
  // other fields still autosave over the limit and just show the red counter.
  blockOverLimit?: boolean;
  /** "input" only: hard character cap on typing (no counter). Longer saved values still display and can be shortened. */
  maxLength?: number;
  // Mandatory column: /api/report-completion requires it, so the header gets a
  // red asterisk (<RequiredMark />).
  required?: boolean;
  // Width classes of extra columns this field's cells span. The header still
  // renders one (empty) cell per extra column so the column widths match a
  // neighbouring table with those columns; body cells use colSpan.
  spanCols?: string[];
}

export interface SectionSpec {
  endpoint: string;
  fields: SectionField[];
  requiredField: string; // drives the "incomplete" count for the tab badge
  addLabel: string;
  emptyText?: string; // empty-state row (omitted for sections seeded to `min`)
  min?: number; // hard floor: rows can't be deleted below this many
  seed?: number; // seed empty rows up to this many on load (convenience only; unlike `min`, these stay deletable)
  max?: number; // cap the number of rows
  kind?: string; // optional sub-kind filter/tag (e.g. testimonials leadership|partner)
  // "Nothing to report" checkbox (reports.no_<section>_confirmed via
  // /api/report-no-rows), shown while the report has no rows — same as Transfers.
  noRows?: { section: string; label: string; confirmedLabel: string };
}

interface RowState {
  key: number; // stable client id (survives reorder/save; drives POST id tracking)
  id: number | null;
  values: Record<string, string>;
  links: Record<string, string[]>;
  dirty: boolean;
  sort_order?: number;
}

// Row coming back from the API: scalar columns + comma-joined link strings.
type ApiRow = { id: number } & Record<string, unknown>;

function MultiLinkInput({
  links,
  onAdd,
  onRemove,
  onUpdate,
  placeholder,
}: {
  links: string[];
  onAdd: () => void;
  onRemove: (index: number) => void;
  onUpdate: (index: number, value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="space-y-1.5">
      {links.map((link, li) => (
        <div key={li} className="flex items-center gap-1.5">
          <Input value={link} onChange={(e) => onUpdate(li, e.target.value)} placeholder={placeholder} className="text-sm" />
          {links.length > 1 && (
            <button onClick={() => onRemove(li)} className="text-muted-foreground hover:text-destructive transition-colors shrink-0" aria-label="Remove link">
              <X className="size-3.5" />
            </button>
          )}
        </div>
      ))}
      <button onClick={onAdd} className="flex items-center gap-1 text-xs text-muted-foreground enabled:hover:text-foreground transition-colors pt-0.5 disabled:cursor-default disabled:opacity-40">
        <Plus className="size-3" /> Add link
      </button>
    </div>
  );
}

// A testimonial photo is EITHER an external URL (photo_link) OR an uploaded image
// (bytes on the testimonials row, served from /api/testimonials/[id]/photo). The
// two are mutually exclusive — choosing one clears the other. Upload needs a saved
// row id, so a brand-new row is persisted (ensureId) before the file is sent.
function PhotoField({
  rowId,
  endpoint,
  photoLink,
  photoFileName,
  onLinkChange,
  ensureId,
  onUploaded,
  onRemoved,
}: {
  rowId: number | null;
  endpoint: string;
  photoLink: string;
  photoFileName: string;
  onLinkChange: (value: string) => void;
  ensureId: () => Promise<number | null>;
  onUploaded: (fileName: string) => void;
  onRemoved: () => void;
}) {
  const confirm = useConfirm();
  const p = labels.testimonials.photo;
  const [mode, setMode] = useState<"link" | "upload">(photoFileName ? "upload" : "link");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploadOk = useUploadSuccess();
  const fileRef = useRef<HTMLInputElement>(null);

  async function pick(file: File | null) {
    if (!file) return;
    setError(null);
    if (!isAllowedImageExtension(file.name)) { setError(p.errorType); return; }
    if (file.size > MAX_PHOTO_BYTES) { setError(p.errorSize.replace("{mb}", String(MAX_PHOTO_MB))); return; }
    setBusy(true); uploadOk.clear();
    try {
      const id = await ensureId();
      if (!id) throw new Error(p.errorSave);
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`${endpoint}/${id}/photo`, { method: "POST", body });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || p.errorSave); }
      const saved: { photo_file_name: string } = await res.json();
      onUploaded(saved.photo_file_name);
      uploadOk.flash();
    } catch (e) {
      setError(e instanceof Error ? e.message : p.errorSave);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove() {
    if (!await confirm({ message: labels.testimonials.photo.deleteConfirm })) return;
    setBusy(true); setError(null);
    try {
      if (rowId) {
        const res = await fetch(`${endpoint}/${rowId}/photo`, { method: "DELETE" });
        if (!res.ok) throw new Error(p.errorSave);
      }
      onRemoved();
    } catch (e) {
      setError(e instanceof Error ? e.message : p.errorSave);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="inline-flex rounded-md border p-0.5 text-xs">
        {(["link", "upload"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={cn("px-2 py-0.5 rounded transition-colors", mode === m ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}
          >
            {m === "link" ? p.linkTab : p.uploadTab}
          </button>
        ))}
      </div>

      {mode === "link" ? (
        <Input value={photoLink} onChange={(e) => onLinkChange(e.target.value)} placeholder={labels.common.placeholders.url} className="text-sm" />
      ) : photoFileName ? (
        <div className="space-y-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${endpoint}/${rowId}/photo`} alt={photoFileName} className="h-16 w-16 rounded object-cover border" />
          <Hint label={photoFileName}>
            <p className="text-xs text-muted-foreground truncate max-w-[10rem]">{photoFileName}</p>
          </Hint>
          <div className="flex items-center gap-3">
            {/* ?download=1 flips the photo route's Content-Disposition to
                attachment so the browser saves the original file rather than
                opening it — same pattern as the documents list. */}
            <a
              href={`${endpoint}/${rowId}/photo?download=1`}
              download={photoFileName}
              className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
            >
              <Download className="size-3" /> {p.download}
            </a>
            <button type="button" onClick={remove} disabled={busy} className="text-xs text-muted-foreground enabled:hover:text-destructive inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-default">
              {busy ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />} {p.remove}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          <input
            ref={fileRef}
            type="file"
            accept={IMAGE_ACCEPT}
            disabled={busy}
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
            className="flex h-9 w-full rounded-md border border-input bg-transparent text-sm outline-none cursor-pointer file:cursor-pointer file:mr-3 file:h-full file:border-0 file:bg-muted file:px-3 file:text-xs file:font-medium disabled:opacity-50"
          />
          <p className="text-xs text-muted-foreground">
            {busy ? <span className="inline-flex items-center gap-1"><Loader2 className="size-3 animate-spin" /> …</span> : p.hint.replace("{mb}", String(MAX_PHOTO_MB))}
          </p>
        </div>
      )}
      <UploadSuccess show={uploadOk.shown} compact />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

type TestimonialPhoto = {
  id: number;
  testimonial_id: number;
  photo_link: string | null;
  photo_file_name: string | null;
  photo_mime_type: string | null;
  photo_size_bytes: number | null;
  has_file: boolean;
  photo_label: string | null;
  photo_credits: string | null;
  sort_order: number;
};

// Photos column for testimonials: fetches from /api/testimonial-photos, renders
// each photo with editable label/credits (saved on blur), a remove button, and
// an "Add photo" panel with upload and link options. Leadership rows can have
// any number of photos; partner rows and "Photos from Project Implementation" entries hold
// one each.
//
// `ensureId` creates the row on demand when it has not been saved yet, so a
// photo can be added before anything is typed (a Photos from Project Implementation row
// usually starts with its photo).
export type TestimonialKind = "leadership" | "ground";

function TestimonialPhotosField({
  testimonialId,
  kind,
  ensureId,
}: {
  testimonialId: number | null;
  kind: TestimonialKind;
  ensureId?: () => Promise<number | null>;
}) {
  const readOnly = useReadOnly();
  const confirm = useConfirm();
  const p = labels.testimonials.photo;

  const [photos, setPhotos] = useState<TestimonialPhoto[]>([]);
  const [drafts, setDrafts] = useState<Record<number, { photo_label: string; photo_credits: string }>>({});
  const [loading, setLoading] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [addMode, setAddMode] = useState<"link" | "upload">("link");
  const [addLink, setAddLink] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const uploadOk = useUploadSuccess();
  const fileRef = useRef<HTMLInputElement>(null);
  // Id of a row this cell created itself (via ensureId): it has no photos yet,
  // so skip the load — a late empty response would wipe the photo just added.
  const createdIdRef = useRef<number | null>(null);

  // Always-current snapshot of photos for use in async/debounced closures.
  const photosRef = useRef<TestimonialPhoto[]>([]);
  photosRef.current = photos;

  // Pending debounce timers and their flush functions, keyed by `${photoId}:${field}`.
  const debounceTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pendingFlushesRef = useRef(new Map<string, () => void>());

  useEffect(() => {
    if (testimonialId == null || testimonialId === createdIdRef.current) return;
    setLoading(true);
    fetch(`/api/testimonial-photos?testimonialId=${testimonialId}`)
      .then((r) => r.json())
      .then((data) => setPhotos(Array.isArray(data) ? data : []))
      .catch(() => setFieldError(labels.testimonials.photo.loadFailed))
      .finally(() => setLoading(false));
  }, [testimonialId]);

  // Re-sync drafts only when the set of photo IDs changes (add/remove/testimonial
  // change), not when individual photo values update from a PATCH response.
  const photoIdsKey = photos.map((ph) => ph.id).join(",");
  useEffect(() => {
    setDrafts(
      Object.fromEntries(
        photos.map((ph) => [ph.id, { photo_label: ph.photo_label ?? "", photo_credits: ph.photo_credits ?? "" }])
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoIdsKey]);

  // On unmount, flush any debounces that are still pending.
  useEffect(() => {
    return () => {
      for (const flush of pendingFlushesRef.current.values()) flush();
    };
  }, []);

  const canAddMore = kind === "leadership" || photos.length < 1;

  // The row id to attach a photo to, creating the row first if needed.
  async function targetId(): Promise<number | null> {
    if (testimonialId != null) return testimonialId;
    if (!ensureId) return null;
    const id = await ensureId();
    createdIdRef.current = id;
    return id;
  }

  async function removePhoto(photoId: number) {
    if (!await confirm({ message: labels.testimonials.photo.deleteConfirm })) return;
    try {
      await fetch(`/api/testimonial-photos?id=${photoId}`, { method: "DELETE" });
      setPhotos((prev) => prev.filter((ph) => ph.id !== photoId));
    } catch {
      setFieldError(labels.testimonials.photo.deleteFailed);
    }
  }

  async function patchPhotoField(
    photoId: number,
    field: "photo_label" | "photo_credits",
    value: string
  ) {
    const photo = photosRef.current.find((ph) => ph.id === photoId);
    if (!photo) return;
    if (value === (photo[field] ?? "")) return;
    try {
      const res = await fetch("/api/testimonial-photos", {
        method: "PATCH",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: photoId, [field]: value || null }),
      });
      if (res.ok) {
        const updated: TestimonialPhoto = await res.json();
        setPhotos((prev) => prev.map((ph) => (ph.id === photoId ? updated : ph)));
      }
    } catch { /* best-effort */ }
  }

  function scheduleSave(
    photoId: number,
    field: "photo_label" | "photo_credits",
    value: string
  ) {
    const key = `${photoId}:${field}`;
    const existing = debounceTimersRef.current.get(key);
    if (existing) clearTimeout(existing);
    const flush = () => {
      debounceTimersRef.current.delete(key);
      pendingFlushesRef.current.delete(key);
      void patchPhotoField(photoId, field, value);
    };
    debounceTimersRef.current.set(key, setTimeout(flush, 600));
    pendingFlushesRef.current.set(key, flush);
  }

  function saveOnBlur(
    photoId: number,
    field: "photo_label" | "photo_credits",
    value: string
  ) {
    const key = `${photoId}:${field}`;
    const existing = debounceTimersRef.current.get(key);
    if (existing) clearTimeout(existing);
    debounceTimersRef.current.delete(key);
    pendingFlushesRef.current.delete(key);
    void patchPhotoField(photoId, field, value);
  }

  async function addLinkPhoto() {
    if (!addLink.trim()) return;
    setAddBusy(true); setAddError(null);
    try {
      const id = await targetId();
      if (id == null) return;
      const res = await fetch("/api/testimonial-photos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ testimonialId: id, photo_link: addLink }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || labels.testimonials.photo.addFailed); }
      const created: TestimonialPhoto = await res.json();
      setPhotos((prev) => [...prev, created]);
      setAddLink("");
    } catch (e) {
      setAddError(e instanceof Error ? e.message : labels.testimonials.photo.addFailed);
    } finally { setAddBusy(false); }
  }

  async function uploadPhoto(file: File | null) {
    if (!file) return;
    setAddError(null);
    if (!isAllowedImageExtension(file.name)) { setAddError(p.errorType); return; }
    if (file.size > MAX_PHOTO_BYTES) { setAddError(p.errorSize.replace("{mb}", String(MAX_PHOTO_MB))); return; }
    setAddBusy(true); uploadOk.clear();
    try {
      const id = await targetId();
      if (id == null) return;
      const body = new FormData();
      body.append("testimonialId", String(id));
      body.append("file", file);
      const res = await fetch("/api/testimonial-photos", { method: "POST", body });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || p.errorSave); }
      const created: TestimonialPhoto = await res.json();
      setPhotos((prev) => [...prev, created]);
      uploadOk.flash();
    } catch (e) {
      setAddError(e instanceof Error ? e.message : p.errorSave);
    } finally {
      setAddBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  if (testimonialId == null && !ensureId) {
    return <p className="text-xs text-muted-foreground">{labels.testimonials.photo.saveRowFirst}</p>;
  }
  if (loading) {
    return <div className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" /> {labels.common.loading}</div>;
  }

  return (
    <div className="space-y-3">
      {photos.length > 0 && (
        <div className="space-y-2">
          {photos.map((photo) => (
            <div key={photo.id} className="rounded border bg-muted/30 p-2 space-y-1.5">
              {photo.has_file ? (
                <div className="flex items-start gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/testimonial-photos/${photo.id}/file`}
                    alt={photo.photo_file_name ?? "photo"}
                    className="h-14 w-14 rounded object-cover border shrink-0"
                  />
                  <div className="min-w-0">
                    <Hint label={photo.photo_file_name ?? undefined}>
                      <p className="text-xs text-muted-foreground truncate">{photo.photo_file_name}</p>
                    </Hint>
                    <a
                      href={`/api/testimonial-photos/${photo.id}/file?download=1`}
                      download={photo.photo_file_name ?? undefined}
                      className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                    >
                      <Download className="size-3" /> {p.download}
                    </a>
                  </div>
                </div>
              ) : (
                <a href={photo.photo_link ?? undefined} target="_blank" rel="noreferrer" className={cn("text-xs break-all", LINK_CLASS)}>
                  {photo.photo_link}
                </a>
              )}
              {/* Caption and credits are both required per photo (report-completion);
                  they have no visible label, so the asterisk trails the input. */}
              <div className="flex items-center">
                <Input
                  value={drafts[photo.id]?.photo_label ?? ""}
                  placeholder={labels.testimonials.placeholders.photoLabel}
                  className="text-xs h-7 flex-1"
                  disabled={readOnly}
                  onChange={(e) => {
                    setDrafts((prev) => ({ ...prev, [photo.id]: { ...prev[photo.id], photo_label: e.target.value } }));
                    scheduleSave(photo.id, "photo_label", e.target.value);
                  }}
                  onBlur={(e) => saveOnBlur(photo.id, "photo_label", e.target.value)}
                />
                <RequiredMark />
              </div>
              <div className="flex items-center">
                <Input
                  value={drafts[photo.id]?.photo_credits ?? ""}
                  placeholder={labels.testimonials.placeholders.photoCredits}
                  className="text-xs h-7 flex-1"
                  disabled={readOnly}
                  onChange={(e) => {
                    setDrafts((prev) => ({ ...prev, [photo.id]: { ...prev[photo.id], photo_credits: e.target.value } }));
                    scheduleSave(photo.id, "photo_credits", e.target.value);
                  }}
                  onBlur={(e) => saveOnBlur(photo.id, "photo_credits", e.target.value)}
                />
                <RequiredMark />
              </div>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => removePhoto(photo.id)}
                  className="text-xs text-muted-foreground enabled:hover:text-destructive inline-flex items-center gap-1 disabled:cursor-default disabled:opacity-40"
                >
                  <Trash2 className="size-3" /> {p.remove}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {!readOnly && canAddMore && (
        <div className="space-y-1.5">
          <div className="inline-flex rounded-md border p-0.5 text-xs">
            {(["link", "upload"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setAddMode(m)}
                className={cn("px-2 py-0.5 rounded transition-colors", addMode === m ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}
              >
                {m === "link" ? p.linkTab : p.uploadTab}
              </button>
            ))}
          </div>
          {addMode === "link" ? (
            <div className="flex items-center gap-1.5">
              <Input
                value={addLink}
                onChange={(e) => setAddLink(e.target.value)}
                placeholder={labels.common.placeholders.url}
                className="text-xs h-7"
              />
              <Button
                size="sm"
                variant="add"
                className="h-7 text-xs shrink-0 gap-1 [fieldset:disabled_&]:opacity-40 [fieldset:disabled_&]:cursor-default"
                onClick={addLinkPhoto}
                disabled={addBusy || !addLink.trim()}
              >
                {addBusy ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3" />}
                {labels.testimonials.photo.add}
              </Button>
            </div>
          ) : (
            <div className="space-y-1">
              <input
                ref={fileRef}
                type="file"
                accept={IMAGE_ACCEPT}
                disabled={addBusy}
                onChange={(e) => uploadPhoto(e.target.files?.[0] ?? null)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent text-sm outline-none cursor-pointer file:cursor-pointer file:mr-3 file:h-full file:border-0 file:bg-muted file:px-3 file:text-xs file:font-medium disabled:opacity-50"
              />
              <p className="text-xs text-muted-foreground">
                {addBusy ? <span className="inline-flex items-center gap-1"><Loader2 className="size-3 animate-spin" /> …</span> : p.hint.replace("{mb}", String(MAX_PHOTO_MB))}
              </p>
            </div>
          )}
          <UploadSuccess show={uploadOk.shown} compact />
          {addError && <p className="text-xs text-destructive">{addError}</p>}
        </div>
      )}

      {fieldError && <p className="text-xs text-destructive">{fieldError}</p>}
    </div>
  );
}

export function SectionTableEditor({
  reportId,
  spec,
  onSaveStateChange,
  commentSection,
  pushCommand,
}: {
  reportId: number;
  spec: SectionSpec;
  onSaveStateChange?: (s: SaveState) => void;
  commentSection?: string;
  pushCommand: (cmd: { undo: () => void; redo: () => void }) => void;
}) {
  const { endpoint, fields, requiredField, addLabel, emptyText, min, seed, max, kind, noRows } = spec;
  const linkKeys = useMemo(() => fields.filter((f) => f.type === "links").map((f) => f.key), [fields]);
  const wordLimits = useWordLimits();
  // Only a NEWLY ADDED row is highlighted yellow; it fades back to white after ~2 s.
  // Editing an existing row never highlights it.
  const [freshKey, setFreshKey] = useState<number | null>(null);
  const freshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashRow = (key: number) => {
    if (freshTimer.current) clearTimeout(freshTimer.current);
    setFreshKey(key);
    freshTimer.current = setTimeout(() => setFreshKey(null), 2000);
  };
  useEffect(() => () => { if (freshTimer.current) clearTimeout(freshTimer.current); }, []);

  const confirm = useConfirm();
  const readOnly = useReadOnly();
  const [rows, setRows] = useState<RowState[]>([]);
  const [noRowsConfirmed, setNoRowsConfirmed] = useState(false);
  const [noRowsSaving, setNoRowsSaving] = useState(false);
  const [noRowsError, setNoRowsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const rowsRef = useRef<RowState[]>([]);
  useEffect(() => { rowsRef.current = rows; }, [rows]);
  const keyRef = useRef(0);
  // Maps a row's stable client key → its server id, so a re-entrant flush never
  // POSTs the same new row twice before React commits the returned id.
  const idByKeyRef = useRef<Map<number, number>>(new Map());

  const emptyRow = useCallback(
    (dirty: boolean): RowState => ({
      key: ++keyRef.current,
      id: null,
      values: Object.fromEntries(fields.filter((f) => f.type !== "links").map((f) => [f.key, ""])),
      links: Object.fromEntries(linkKeys.map((k) => [k, [""]])),
      dirty,
    }),
    [fields, linkKeys]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}?reportId=${reportId}${kind ? `&kind=${kind}` : ""}`);
      if (!res.ok) throw new Error(labels.reportUi.tableLoadFailed);
      const data: ApiRow[] = await res.json();
      keyRef.current = 0;
      idByKeyRef.current = new Map();
      const hasPhoto = fields.some((f) => f.type === "photo");
      const loaded: RowState[] = data.map((r) => {
        const key = ++keyRef.current;
        idByKeyRef.current.set(key, r.id);
        return {
          key,
          id: r.id,
          values: Object.fromEntries([
            ...fields.filter((f) => f.type !== "links").map((f) => [f.key, (r[f.key] as string) ?? ""]),
            // photo_file_name is read-only metadata (not a spec field) telling the
            // photo cell an uploaded image exists; carried alongside the fields.
            ...(hasPhoto ? [["photo_file_name", (r.photo_file_name as string) ?? ""]] : []),
          ]),
          links: Object.fromEntries(
            linkKeys.map((k) => {
              const raw = r[k] as string | null;
              return [k, raw ? raw.split(",").map((l) => l.trim()).filter(Boolean) : [""]];
            })
          ),
          dirty: false,
          sort_order: typeof r.sort_order === "number" ? r.sort_order : undefined,
        };
      });
      const seedTo = Math.max(min ?? 0, seed ?? 0);
      while (loaded.length < seedTo) loaded.push(emptyRow(false));
      setRows(loaded);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.reportUi.unknownError);
    } finally {
      setLoading(false);
    }
  }, [endpoint, reportId, fields, linkKeys, min, seed, emptyRow, kind]);

  useEffect(() => { load(); }, [load]);

  const buildPayload = useCallback((row: RowState) => {
    const payload: Record<string, string | null> = {};
    for (const f of fields) {
      payload[f.key] =
        f.type === "links"
          ? row.links[f.key].filter((l) => l.trim()).join(",") || null
          : row.values[f.key] || null;
    }
    return payload;
  }, [fields]);

  // Persist a row immediately (used by the photo upload, which needs a server id
  // before it can attach bytes — even for an otherwise-empty new row that the
  // debounced autosave would skip). Returns the id, or throws on failure.
  const forceCreateRow = useCallback(async (row: RowState): Promise<number | null> => {
    const existing = row.id ?? idByKeyRef.current.get(row.key) ?? null;
    if (existing !== null) return existing;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId, ...(kind ? { kind } : {}), ...buildPayload(row) }),
    });
    if (!res.ok) throw new Error(labels.reportUi.tableSaveRowFailed);
    const saved: { id: number } = await res.json();
    idByKeyRef.current.set(row.key, saved.id);
    setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, id: saved.id } : r)));
    return saved.id;
  }, [endpoint, reportId, kind, buildPayload]);

  // Does a field marked blockOverLimit (Testimonials) exceed its cap on this row? Such
  // rows are held back from saving and surface as an autosave error (see flush).
  const isOverLimit = useCallback(
    (row: RowState) =>
      fields.some((f) => f.blockOverLimit && f.limitKey && f.type !== "links" && wordCount(row.values[f.key] ?? "") > wordLimits.limit(f.limitKey)),
    [fields, wordLimits]
  );

  // Save every dirty row. New rows (no id) POST once — tracked by client key so a
  // re-entrant flush can't double-create — the rest PATCH. A row's dirty flag is
  // only cleared if its content hasn't changed since we snapshotted it, so edits
  // made mid-save aren't lost. A row that exceeds a word limit is left unsaved
  // (and dirty) and, after the valid rows persist, we throw so the shared autosave
  // indicator reports an error — the user can type past the limit but it won't save
  // until shortened.
  const flush = useCallback(async () => {
    let overLimit = false;
    for (const row of rowsRef.current) {
      if (!row.dirty) continue;
      const effectiveId = row.id ?? idByKeyRef.current.get(row.key) ?? null;
      // Hold off creating a brand-new row until it has some content (a blank row
      // added but never typed into shouldn't hit the database).
      const isEmpty = fields.every((f) =>
        f.type === "links" ? row.links[f.key].every((l) => !l.trim()) : !(row.values[f.key] ?? "").trim()
      );
      if (effectiveId === null && isEmpty) continue;
      if (isOverLimit(row)) { overLimit = true; continue; }
      const payload = buildPayload(row);
      const snapshot = JSON.stringify(payload);
      const clear = (r: RowState, extra: Partial<RowState>): RowState =>
        r.key === row.key ? { ...r, ...extra, dirty: JSON.stringify(buildPayload({ ...r, ...extra })) === snapshot ? false : r.dirty } : r;

      if (effectiveId === null) {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reportId, ...(kind ? { kind } : {}), ...payload }),
        });
        if (!res.ok) throw new Error(labels.reportUi.tableSaveRowFailed);
        const saved: { id: number } = await res.json();
        idByKeyRef.current.set(row.key, saved.id);
        setRows((prev) => prev.map((r) => clear(r, { id: saved.id })));
      } else {
        const res = await fetch(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: effectiveId, ...payload }),
        });
        if (!res.ok) throw new Error(labels.reportUi.tableSaveRowIdFailed.replace("{id}", String(effectiveId)));
        setRows((prev) => prev.map((r) => clear(r, { id: effectiveId })));
      }
    }
    // Valid rows are now saved; flag the over-limit ones so autosave shows an error.
    if (overLimit) throw new Error(labels.reportUi.tableOverLimit);
  }, [endpoint, reportId, fields, buildPayload, isOverLimit, kind]);

  const { schedule, flushNow } = useAutosave(flush, { onStateChange: onSaveStateChange });

  // Flush any pending edit on unmount (e.g. switching section tabs).
  useEffect(() => () => { flushNow(); }, [flushNow]);

  function updateField(i: number, key: string, value: string) {
    const field = fields.find((f) => f.key === key);
    // Dropdown picks are discrete choices, so each one gets its own undo step
    // (a multiselect toggle is one step, the same as changing a select).
    if (field?.type === "select" || field?.type === "multiselect" || field?.type === "searchable") {
      const row = rowsRef.current[i];
      const before = row.values[key];
      setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, values: { ...r.values, [key]: value }, dirty: true } : r)));
      schedule();
      pushCommand({
        undo: () => { setRows((prev) => prev.map((r) => r.key === row.key ? { ...r, values: { ...r.values, [key]: before }, dirty: true } : r)); schedule(); },
        redo: () => { setRows((prev) => prev.map((r) => r.key === row.key ? { ...r, values: { ...r.values, [key]: value }, dirty: true } : r)); schedule(); },
      });
    } else {
      setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, values: { ...r.values, [key]: value }, dirty: true } : r)));
      schedule();
    }
  }
  function mutateLinks(i: number, key: string, fn: (arr: string[]) => string[]) {
    const row = rowsRef.current[i];
    const before = row.links[key];
    const after = fn(before);
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, links: { ...r.links, [key]: after }, dirty: true } : r)));
    schedule();
    pushCommand({
      undo: () => { setRows((prev) => prev.map((r) => r.key === row.key ? { ...r, links: { ...r.links, [key]: before }, dirty: true } : r)); schedule(); },
      redo: () => { setRows((prev) => prev.map((r) => r.key === row.key ? { ...r, links: { ...r.links, [key]: after }, dirty: true } : r)); schedule(); },
    });
  }
  // Sync locally-known values (e.g. photo metadata) without marking the row dirty
  // or scheduling a save — the server already persisted these via the photo route.
  function patchRowValues(rowKey: number, patch: Record<string, string>) {
    setRows((prev) => prev.map((r) => (r.key === rowKey ? { ...r, values: { ...r.values, ...patch } } : r)));
  }
  function addRow() {
    if (max !== undefined && rows.length >= max) return;
    // Adding a row ends "nothing to report": clear the saved flag now (not once the row is
    // saved), so completion and the sidebar tick update straight away. A failure shows
    // noRowsError but doesn't block the new row.
    if (noRows && noRowsConfirmed) void setNoRowsFlag(false);
    const newRow = emptyRow(true);
    setRows((prev) => [...prev, newRow]);
    flashRow(newRow.key);
    let currentId: number | null = null;
    let snapshot: RowState = newRow;
    pushCommand({
      undo: async () => {
        snapshot = rowsRef.current.find((r) => r.key === newRow.key) ?? snapshot;
        const effectiveId = snapshot.id ?? idByKeyRef.current.get(newRow.key) ?? null;
        if (effectiveId != null) {
          await fetch(`${endpoint}?id=${effectiveId}`, { method: "DELETE" });
          currentId = effectiveId;
        }
        idByKeyRef.current.delete(newRow.key);
        setRows((prev) => prev.filter((r) => r.key !== newRow.key));
      },
      redo: async () => {
        if (currentId == null) {
          setRows((prev) => [...prev, { ...snapshot, dirty: true }]);
        } else {
          const body = { reportId, ...(kind ? { kind } : {}), ...buildPayload(snapshot) };
          const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
          if (!res.ok) return;
          const saved: { id: number } = await res.json();
          currentId = saved.id;
          idByKeyRef.current.set(newRow.key, saved.id);
          setRows((prev) => [...prev, { ...snapshot, id: saved.id, dirty: false }]);
        }
      },
    });
  }
  async function deleteRow(i: number) {
    const row = rows[i];
    const hasContent = Object.values(row.values).some((v) => typeof v === "string" ? v.trim() : !!v);
    if (hasContent && !await confirm({ message: labels.reportUi.tableDeleteRowConfirm })) return;
    const effectiveId = row.id ?? idByKeyRef.current.get(row.key) ?? null;
    if (effectiveId != null) await fetch(`${endpoint}?id=${effectiveId}`, { method: "DELETE" });
    idByKeyRef.current.delete(row.key);
    setRows((prev) => prev.filter((_, idx) => idx !== i));
    let currentId: number | null = null;
    const isEmpty = fields.every((f) =>
      f.type === "links" ? row.links[f.key].every((l) => !l.trim()) : !(row.values[f.key] ?? "").trim()
    );
    pushCommand({
      undo: async () => {
        if (effectiveId === null && isEmpty) {
          setRows((prev) => { const next = [...prev]; next.splice(i, 0, { ...row, dirty: false }); return next; });
          return;
        }
        const body: Record<string, unknown> = { reportId, ...(kind ? { kind } : {}), ...buildPayload(row) };
        if (row.sort_order !== undefined) body.sort_order = row.sort_order;
        const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!res.ok) return;
        const saved: { id: number } = await res.json();
        currentId = saved.id;
        idByKeyRef.current.set(row.key, saved.id);
        setRows((prev) => { const next = [...prev]; next.splice(i, 0, { ...row, id: saved.id, dirty: false }); return next; });
      },
      redo: async () => {
        if (currentId != null) await fetch(`${endpoint}?id=${currentId}`, { method: "DELETE" });
        idByKeyRef.current.delete(row.key);
        setRows((prev) => prev.filter((r) => r.key !== row.key));
      },
    });
  }

  // "Nothing to report" confirmation. The section counts as complete with zero
  // rows only when it is set; the server clears it when a row is added, so it is
  // mirrored here once a saved row exists.
  const savedCount = rows.filter((r) => r.id != null).length;
  const noRowsSection = noRows?.section;
  useEffect(() => {
    if (!noRowsSection) return;
    let cancelled = false;
    fetch(`/api/report-no-rows?reportId=${reportId}&section=${noRowsSection}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (!cancelled && data) setNoRowsConfirmed(data.confirmed === true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [reportId, noRowsSection]);
  useEffect(() => { if (savedCount > 0) setNoRowsConfirmed(false); }, [savedCount]);

  async function setNoRowsFlag(confirmed: boolean) {
    if (!noRows) return;
    setNoRowsSaving(true);
    setNoRowsError(null);
    // Same save-state channel as the autosave, so the editor refetches
    // completion and the sidebar tick updates.
    onSaveStateChange?.("saving");
    try {
      const res = await fetch("/api/report-no-rows", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportId, section: noRows.section, confirmed }),
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error || labels.common.saveFailed); }
      const data = await res.json();
      setNoRowsConfirmed(data.confirmed === true);
      onSaveStateChange?.("saved");
    } catch (e) {
      onSaveStateChange?.("error");
      setNoRowsError(e instanceof Error ? e.message : labels.common.saveFailed);
    } finally {
      setNoRowsSaving(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) {
    return <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>;
  }

  // number + fields (incl. any spanned columns) + actions
  const colCount = 2 + fields.reduce((n, f) => n + 1 + (f.spanCols?.length ?? 0), 0);
  const minRows = min ?? 0;
  const canAdd = max === undefined || rows.length < max;

  return (
    <div className="space-y-3">
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className={cn("border-b", HEAD_BG)}>
            <th className={cn("text-left px-4 py-3 w-10", HEAD_BG, HEAD_COLOR, HEAD_TEXT)}>#</th>
            {fields.map((f) => (
              <Fragment key={f.key}>
              <th className={cn("text-left px-4 py-3", HEAD_BG, HEAD_COLOR, HEAD_TEXT, f.headClass, f.spanCols && "whitespace-nowrap overflow-visible")}>
                {f.header}{f.required && <RequiredMark />}
                {/* The column's instruction / example, behind an info icon. Photo columns
                    append the CRAF'd image standards (after the column's own remark, if any). */}
                {(() => {
                  const isPhoto = f.type === "photo" || f.type === "testimonial-photos";
                  const description = isPhoto
                    ? [f.remark, labels.common.imageStandards].filter(Boolean).join("\n\n")
                    : f.remark;
                  return description ? (
                    <span className="ml-1.5 inline-block align-middle">
                      <InfoPopover description={description} triggerTitle={f.header} descriptionHeading={labels.common.aboutColumn} />
                    </span>
                  ) : null;
                })()}
              </th>
              {f.spanCols?.map((c, ci) => (
                <th key={ci} aria-hidden className={cn("px-4 py-3", HEAD_BG, c)} />
              ))}
              </Fragment>
            ))}
            <th className={cn("w-10 px-4 py-3", HEAD_BG, HEAD_COLOR, HEAD_TEXT)} />
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row, i) => (
            <tr key={row.key} className={cn("transition-colors duration-700", row.key === freshKey && "bg-crafd-yellow-100")}>
              <td className="px-4 py-3 align-top text-sm tabular-nums text-crafd-grey-600">{i + 1}.</td>
              {fields.map((f) => (
                <td key={f.key} colSpan={1 + (f.spanCols?.length ?? 0)} className="px-4 py-3 align-top">
                  {f.type === "input" ? (
                    <Input value={row.values[f.key]} onChange={(e) => updateField(i, f.key, e.target.value)} placeholder={f.placeholder} maxLength={f.maxLength} className="text-sm" />
                  ) : f.type === "textarea" ? (
                    <div className="space-y-1">
                      <AutoTextarea value={row.values[f.key]} onChange={(e) => updateField(i, f.key, e.target.value)} placeholder={f.placeholder} />
                      {f.limitKey && <WordCounter value={row.values[f.key]} limitKey={f.limitKey} overNote={f.blockOverLimit ? labels.reportUi.tableOverLimitNote : undefined} />}
                    </div>
                  ) : f.type === "photo" ? (
                    <PhotoField
                      rowId={row.id}
                      endpoint={endpoint}
                      photoLink={row.values[f.key] ?? ""}
                      photoFileName={row.values["photo_file_name"] ?? ""}
                      onLinkChange={(val) => {
                        updateField(i, f.key, val);
                        // A link supersedes any uploaded photo (mutually exclusive);
                        // reflect that locally — the API clears the bytes on save.
                        if (val.trim()) patchRowValues(row.key, { photo_file_name: "" });
                      }}
                      ensureId={() => forceCreateRow(rowsRef.current.find((r) => r.key === row.key) ?? row)}
                      onUploaded={(fileName) => patchRowValues(row.key, { photo_file_name: fileName, [f.key]: "" })}
                      onRemoved={() => patchRowValues(row.key, { photo_file_name: "" })}
                    />
                  ) : f.type === "testimonial-photos" ? (
                    <TestimonialPhotosField
                      testimonialId={row.id}
                      kind={(kind ?? "leadership") as TestimonialKind}
                      ensureId={() => forceCreateRow(rowsRef.current.find((r) => r.key === row.key) ?? row)}
                    />
                  ) : f.type === "multiselect" ? (
                    <MultiSelect
                      staticItems={f.options ?? []}
                      value={splitMulti(row.values[f.key])}
                      onChange={(next) => updateField(i, f.key, joinMulti(next))}
                      placeholder={f.placeholder ?? labels.reportUi.tableSelect}
                    />
                  ) : f.type === "searchable" ? (
                    <SearchableSelect
                      optionKey={f.optionKey ?? ""}
                      value={row.values[f.key] ?? ""}
                      onChange={(v) => updateField(i, f.key, v)}
                      placeholder={f.placeholder}
                      allowCustom
                      searchPlaceholder={labels.reportUi.tableSearchOrType}
                    />
                  ) : f.type === "select" ? (
                    <Select value={row.values[f.key] || "none"} onValueChange={(v) => updateField(i, f.key, v === "none" ? "" : v)}>
                      <SelectTrigger className="w-full h-9 text-sm">
                        {row.values[f.key] ? <span>{row.values[f.key]}</span> : <span className="text-muted-foreground">{f.placeholder ?? labels.reportUi.tableSelect}</span>}
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none"><span className="text-muted-foreground">—</span></SelectItem>
                        {f.options?.map((opt) => (
                          <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <MultiLinkInput
                      links={row.links[f.key]}
                      onAdd={() => mutateLinks(i, f.key, (arr) => [...arr, ""])}
                      onRemove={(li) => mutateLinks(i, f.key, (arr) => arr.filter((_, x) => x !== li))}
                      onUpdate={(li, val) => mutateLinks(i, f.key, (arr) => arr.map((l, x) => (x === li ? val : l)))}
                      placeholder={f.placeholder ?? labels.common.placeholders.url}
                    />
                  )}
                </td>
              ))}
              <td className="px-4 py-3 align-top text-center">
                <div className="flex items-center justify-center gap-1.5">
                  {commentSection && row.id != null && (
                    <ItemComments section={commentSection} itemId={row.id} />
                  )}
                  {rows.length > minRows && (
                    <button onClick={() => deleteRow(i)} className="text-muted-foreground enabled:hover:text-destructive transition-colors disabled:cursor-default disabled:opacity-40" aria-label="Delete row">
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {rows.length === 0 && noRows && (
            // Inside the empty table: centred text + the "nothing to report" checkbox.
            <tr>
              <td colSpan={colCount} className="px-4">
                <NoRowsEmptyState
                  emptyText={emptyText}
                  label={noRows.label}
                  confirmedLabel={noRows.confirmedLabel}
                  confirmed={noRowsConfirmed}
                  saving={noRowsSaving}
                  readOnly={readOnly}
                  onChange={setNoRowsFlag}
                />
              </td>
            </tr>
          )}
          {rows.length === 0 && !noRows && emptyText && (
            <tr>
              <td colSpan={colCount} className="px-4 py-12 text-center text-sm text-muted-foreground">{emptyText}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
    {/* Below the table, right-aligned — like the project document's Add buttons.
        (The "nothing to report" checkbox lives inside the empty table.) */}
    {canAdd && (
      <div className="flex items-center justify-end gap-3">
        <Button onClick={addRow} variant="add" size="sm" className="gap-1 disabled:cursor-default disabled:opacity-40">
          <Plus className="size-4" />{addLabel}
        </Button>
      </div>
    )}
    {noRowsError && <p className="text-xs text-destructive">{noRowsError}</p>}
    </div>
  );
}

// ── Per-section specs ────────────────────────────────────────────────────────

// Built lazily (not at module load) so the labels it reads reflect admin
// overrides: called from the consumer's render via useMemo, which on the server
// runs after the root layout has applied overrides — so SSR matches the client.
export function buildSectionSpecs(): Record<string, SectionSpec> {
  return {
  achievements: {
    endpoint: "/api/achievements",
    requiredField: "achievement",
    addLabel: labels.partnerEditor.addAchievement,
    emptyText: labels.partnerEditor.emptyKeyAchievements,
    min: 3,
    max: 3,
    fields: [
      { key: "achievement", header: labels.keyAchievements.columns.achievement, remark: labels.keyAchievements.remarks.achievement, type: "textarea", placeholder: labels.placeholders.achievement, headClass: "w-[35%]", required: true, limitKey: "key_achievements.achievement" },
      { key: "significance", header: labels.keyAchievements.columns.significance, remark: labels.keyAchievements.remarks.significance, type: "textarea", placeholder: labels.placeholders.significance, headClass: "w-[35%]", limitKey: "key_achievements.significance", required: true },
      { key: "links", header: labels.common.columns.links, remark: labels.keyAchievements.remarks.links, type: "links", placeholder: labels.common.placeholders.url, headClass: "w-64" },
    ],
  },
  partnerships: {
    endpoint: "/api/partnerships",
    requiredField: "partner_organization",
    addLabel: labels.partnerEditor.addPartner,
    emptyText: labels.partnerEditor.emptyPartnerships,
    noRows: { section: "partnerships", label: labels.partnerships.noRows, confirmedLabel: labels.partnerships.noRowsConfirmed },
    fields: [
      { key: "partner_organization", header: labels.partnerships.columns.partnerOrganization, remark: labels.partnerships.remarks.partnerOrganization, type: "searchable", optionKey: "implementingOrganizations", placeholder: labels.partnerships.placeholders.partnerOrganization, headClass: "w-[28%]", required: true },
      { key: "result", header: labels.partnerships.columns.result, remark: labels.partnerships.remarks.result, type: "textarea", placeholder: labels.placeholders.partnershipResult, limitKey: "partnerships.result", required: true },
      { key: "links", header: labels.common.columns.links, remark: labels.partnerships.remarks.links, type: "links", placeholder: labels.common.placeholders.url, headClass: "w-64" },
    ],
  },
  results: {
    endpoint: "/api/results",
    requiredField: "context",
    addLabel: labels.partnerEditor.addResult,
    min: 1,
    max: 3,
    fields: [
      { key: "context", header: labels.results.columns.context, remark: labels.results.remarks.context, type: "textarea", placeholder: labels.placeholders.resultContext, headClass: "w-[25%]", required: true, limitKey: "results.context" },
      { key: "data_driven_decision", header: labels.results.columns.dataDrivenDecision, remark: labels.results.remarks.dataDrivenDecision, type: "textarea", placeholder: labels.placeholders.dataDrivenDecision, headClass: "w-[25%]", limitKey: "results.data_driven_decision", required: true },
      { key: "resulting_impact", header: labels.results.columns.resultingImpact, remark: labels.results.remarks.resultingImpact, type: "textarea", placeholder: labels.placeholders.resultingImpact, headClass: "w-[25%]", limitKey: "results.resulting_impact", required: true },
      { key: "links", header: labels.common.columns.links, remark: labels.results.remarks.links, type: "links", placeholder: labels.common.placeholders.url, headClass: "w-48" },
    ],
  },
  lessons: {
    endpoint: "/api/lessons-learned",
    requiredField: "lesson_learned",
    addLabel: labels.partnerEditor.addLesson,
    emptyText: labels.partnerEditor.emptyLessons,
    min: 1,
    max: 5,
    fields: [
      { key: "category", header: labels.lessons.columns.category, remark: labels.lessons.remarks.category, type: "multiselect", options: optionValues("lessonsCategory"), placeholder: labels.placeholders.lessonCategory, headClass: "w-52", required: true },
      { key: "lesson_learned", header: labels.lessons.columns.lessonLearned, remark: labels.lessons.remarks.lessonLearned, type: "textarea", placeholder: labels.placeholders.lessonLearned, headClass: "w-[38%]", required: true, limitKey: "lessons_learned.lesson_learned" },
      { key: "adjustment_informed", header: labels.lessons.columns.adjustmentInformed, remark: labels.lessons.remarks.adjustmentInformed, type: "textarea", placeholder: labels.placeholders.adjustmentInformed, limitKey: "lessons_learned.adjustment_informed", required: true },
    ],
  },
  "external-coverage": {
    endpoint: "/api/external-coverage",
    requiredField: "description",
    addLabel: labels.partnerEditor.addCoverage,
    min: 1,
    max: 3,
    fields: [
      { key: "type", header: labels.externalCoverage.columns.type, remark: labels.externalCoverage.remarks.type, type: "select", options: optionValues("externalCoverageType"), headClass: "w-44", placeholder: labels.placeholders.coverageType, required: true },
      { key: "description", header: labels.externalCoverage.columns.description, remark: labels.externalCoverage.remarks.description, type: "textarea", placeholder: labels.placeholders.coverageDescription, headClass: "w-[28%]", required: true, limitKey: "external_coverage.description" },
      { key: "reach_indicator", header: labels.externalCoverage.columns.reachIndicator, remark: labels.externalCoverage.remarks.reachIndicator, type: "textarea", placeholder: labels.placeholders.reachIndicator, headClass: "w-[20%]", limitKey: "external_coverage.reach_indicator", required: true },
      { key: "links", header: labels.common.columns.links, remark: labels.externalCoverage.remarks.links, type: "links", placeholder: labels.common.placeholders.url, headClass: "w-52" },
    ],
  },
  };
}

// Testimonials render two tables in one tab, distinguished by `kind`: one
// leadership quote (exactly one, 25-word limit; required) and the photos from
// project implementation. The photo of the person quoted is optional. (A
// third table, partner/user quotes, was removed; old rows of kind 'partner'
// stay in the database but are no longer shown or checked.)
const TESTIMONIAL_BASE_FIELDS = (limitKey: string, required: boolean): SectionField[] => [
  { key: "quote", header: labels.testimonials.columns.quote, type: "textarea", placeholder: labels.testimonials.placeholders.quote, headClass: "w-[30%] min-w-[240px]", limitKey, blockOverLimit: true, required },
  { key: "person_name", header: labels.testimonials.columns.personName, type: "input", placeholder: labels.testimonials.placeholders.personName, headClass: "w-40", required, maxLength: 100 },
  { key: "person_title", header: labels.testimonials.columns.personTitle, type: "input", placeholder: labels.testimonials.placeholders.personTitle, headClass: "w-44", required, maxLength: 100 },
  { key: "_photos", header: labels.testimonials.columns.photoOptional, type: "testimonial-photos", headClass: "w-64" },
];

// "Photos from Project Implementation": up to five entries, each a description & short
// caption and one photo (upload or link) with its own caption and credits —
// the same photo cell as the partner quotes. Stored as
// testimonials rows of kind 'ground': `quote` holds the description, photos
// live in testimonial_photos.
//
// The table has exactly the quote tables' columns (TESTIMONIAL_BASE_FIELDS:
// Quote, Name, Title, Photo, same width classes), and the description cell spans
// the first three (`spanCols`). The browser therefore sizes every column the
// same way in both tables, so Photo lines up with the quotes' Photo column.
const groundPhotoFields = (): SectionField[] => [
  {
    key: "quote", header: labels.testimonials.columns.caption, type: "textarea",
    placeholder: labels.testimonials.placeholders.caption, limitKey: "testimonials.ground_description", blockOverLimit: true,
    headClass: "w-[30%] min-w-[240px]", spanCols: ["w-40", "w-44"],
  },
  { key: "_photos", header: labels.testimonials.columns.photoLink, type: "testimonial-photos", headClass: "w-64" },
];

export function buildTestimonialSpecs(): Record<TestimonialKind, SectionSpec> {
  return {
    leadership: {
      endpoint: "/api/testimonials",
      kind: "leadership",
      requiredField: "quote",
      addLabel: labels.partnerEditor.addTestimonial,
      min: 1,
      max: 1,
      fields: TESTIMONIAL_BASE_FIELDS("testimonials.leadership_quote", true),
    },
    ground: {
      endpoint: "/api/testimonials",
      kind: "ground",
      requiredField: "quote",
      addLabel: labels.partnerEditor.addGroundPhoto,
      emptyText: labels.partnerEditor.emptyGroundPhotos,
      noRows: { section: "photos", label: labels.testimonials.noRows, confirmedLabel: labels.testimonials.noRowsConfirmed },
      max: 5,
      fields: groundPhotoFields(),
    },
  };
}
