"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MessageSquare, MessageSquarePlus, Check, Trash2, Loader2, RotateCcw } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { toDisplayHtml, richTextLength } from "@/lib/richtext";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Hint } from "@/components/ui/hint";
import labels from "@/lib/labels";

// Comment bodies are rich text limited to bold, italic, underline and links. They
// are shown through the same sanitised rendering narratives use (toDisplayHtml +
// .rich-html), which also turns older plain-text comments into paragraphs / line
// breaks with any markup escaped.
const COMMENT_TOOLS = ["bold", "italic", "underline", "createLink"] as ("bold" | "italic" | "underline" | "createLink")[];
const isBlank = (v: string) => richTextLength(v.trim()) === 0;

function CommentBody({ html, className }: { html: string; className?: string }) {
  return <div className={cn("rich-html break-words", className)} dangerouslySetInnerHTML={{ __html: toDisplayHtml(html) }} />;
}

// ── Draggable / resizable comment panel ──────────────────────────────────────
// The popover is a floating panel: its header drags it, the bottom-right corner
// resizes it, and it is always clamped to stay fully inside the viewport. Only the
// size is remembered (per browser); the position resets each time it opens.
const PANEL_MARGIN = 8;
const PANEL_MIN_W = 320;
const PANEL_MIN_H = 240;
const PANEL_SIZE_KEY = "prism-comment-panel-size";

interface PanelRect { left: number; top: number; width: number; height: number }

const clampNum = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(max, min));

function clampRect(r: PanelRect): PanelRect {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = clampNum(r.width, Math.min(PANEL_MIN_W, vw - 2 * PANEL_MARGIN), vw - 2 * PANEL_MARGIN);
  const height = clampNum(r.height, Math.min(PANEL_MIN_H, vh - 2 * PANEL_MARGIN), vh - 2 * PANEL_MARGIN);
  return {
    width,
    height,
    left: clampNum(r.left, PANEL_MARGIN, vw - PANEL_MARGIN - width),
    top: clampNum(r.top, PANEL_MARGIN, vh - PANEL_MARGIN - height),
  };
}

function loadPanelSize(): { w: number; h: number } {
  try {
    const p = JSON.parse(localStorage.getItem(PANEL_SIZE_KEY) ?? "null");
    if (p && Number.isFinite(p.w) && Number.isFinite(p.h)) return { w: p.w, h: p.h };
  } catch { /* storage unavailable or corrupt — use the default */ }
  return { w: 320, h: 380 };
}

function savePanelSize(w: number, h: number) {
  try { localStorage.setItem(PANEL_SIZE_KEY, JSON.stringify({ w, h })); } catch { /* ignore */ }
}

export interface ItemComment {
  id: number;
  report_id: number;
  section: string;
  item_id: number | null;
  parent_id: number | null;
  body: string;
  resolved: boolean;
  partner_addressed: boolean;
  author: string | null;
  author_role?: string | null;
  created_at: string;
  partner_short_name?: string | null;
  partner_long_name?: string | null;
}

interface CommentsContextValue {
  enabled: boolean;
  readOnly: boolean;
  role: string;
  /** False while the document is with CRAF'd or finished: partners then see no comments at all. */
  editable: boolean;
  reportId: number | null;
  commentsFor: (section: string, itemId: number | null) => ItemComment[];
  add: (section: string, itemId: number | null, body: string, parentId?: number | null) => Promise<void>;
  setResolved: (id: number, resolved: boolean) => Promise<void>;
  setAddressed: (id: number, addressed: boolean) => Promise<void>;
  updateBody: (id: number, body: string) => Promise<void>;
  remove: (id: number) => Promise<void>;
}

const CommentsContext = createContext<CommentsContextValue>({
  enabled: false,
  readOnly: false,
  role: "admin",
  editable: true,
  reportId: null,
  commentsFor: () => [],
  add: async () => {},
  setResolved: async () => {},
  setAddressed: async () => {},
  updateBody: async () => {},
  remove: async () => {},
});

export function useComments() {
  return useContext(CommentsContext);
}

// Loads every comment for a report once and hands them out per item.
// `role` drives which controls are shown; `readOnly` controls interactivity only.
export function CommentsProvider({
  reportId,
  enabled,
  readOnly = false,
  role = "admin",
  editable = true,
  children,
}: {
  reportId: number | null;
  enabled: boolean;
  readOnly?: boolean;
  role?: string;
  editable?: boolean;
  children: ReactNode;
}) {
  const confirm = useConfirm();
  const [comments, setComments] = useState<ItemComment[]>([]);

  useEffect(() => {
    if (!enabled || !reportId) { setComments([]); return; }
    let alive = true;
    fetch(`/api/comments?reportId=${reportId}`)
      .then((r) => r.json())
      .then((data: ItemComment[]) => { if (alive) setComments(Array.isArray(data) ? data : []); })
      .catch(() => {});
    return () => { alive = false; };
  }, [reportId, enabled]);

  const commentsFor = useCallback(
    (section: string, itemId: number | null) =>
      comments.filter((c) => c.section === section && (c.item_id ?? null) === (itemId ?? null)),
    [comments]
  );

  const add = useCallback(async (section: string, itemId: number | null, body: string, parentId?: number | null) => {
    if (!reportId) return;
    const res = await fetch("/api/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId, section, itemId, body, ...(parentId != null ? { parentId } : {}) }),
    });
    if (res.ok) { const created = await res.json(); setComments((prev) => [...prev, created]); }
  }, [reportId]);

  const setResolved = useCallback(async (id: number, resolved: boolean) => {
    const res = await fetch("/api/comments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, resolved }),
    });
    if (res.ok) setComments((prev) => prev.map((c) => (c.id === id ? { ...c, resolved } : c)));
  }, []);

  // Optimistic; reverts on failure. Mirrors the partner homepage confirmation.
  const setAddressed = useCallback(async (id: number, addressed: boolean) => {
    setComments((prev) => prev.map((c) => (c.id === id ? { ...c, partner_addressed: addressed } : c)));
    try {
      const res = await fetch("/api/comments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, partner_addressed: addressed }),
      });
      if (!res.ok) throw new Error("failed");
    } catch {
      setComments((prev) => prev.map((c) => (c.id === id ? { ...c, partner_addressed: !addressed } : c)));
    }
  }, []);

  const updateBody = useCallback(async (id: number, body: string) => {
    const res = await fetch("/api/comments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, body }),
    });
    if (res.ok) setComments((prev) => prev.map((c) => (c.id === id ? { ...c, body } : c)));
  }, []);

  const remove = useCallback(async (id: number) => {
    if (!await confirm({ message: labels.reportUiComments.deleteConfirm })) return;
    const res = await fetch(`/api/comments?id=${id}`, { method: "DELETE" });
    if (res.ok) setComments((prev) => prev.filter((c) => c.id !== id));
  }, [confirm]);

  return (
    <CommentsContext.Provider value={{ enabled, readOnly, role, editable, reportId, commentsFor, add, setResolved, setAddressed, updateBody, remove }}>
      {children}
    </CommentsContext.Provider>
  );
}

// Inline comment affordance for a single item. Admins add/resolve/delete;
// partners only see the icon when a comment exists and can mark it addressed.
// `readOnly` makes controls non-interactive; `role` decides which controls appear.
// `itemId` null attaches to the section.
export function ItemComments({ section, itemId }: { section: string; itemId?: number | null }) {
  const { enabled, readOnly, role, editable, commentsFor, add, setResolved, setAddressed, updateBody, remove } = useComments();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  // id of the top-level comment whose reply box is open; null = none
  const [openReplyId, setOpenReplyId] = useState<number | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  // id of the comment or reply being edited; null = none
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  // The popover is rendered in a portal (see below) so the table's overflow-x-auto
  // wrapper can't clip it. `rect` is its on-screen box, always inside the viewport.
  const [rect, setRect] = useState<PanelRect | null>(null);
  const rectRef = useRef<PanelRect | null>(null);
  rectRef.current = rect;
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const resizeRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  // Both admins and partners open/close the popover with a click. Dismiss via
  // clicking the trigger again, clicking outside the panel, or pressing Escape.
  const panelRef = useRef<HTMLDivElement>(null);

  // Initial placement: beside the trigger (right edges aligned, below it — or above
  // when there is no room), then shifted fully on-screen.
  useLayoutEffect(() => {
    if (!open) { setRect(null); return; }
    const el = btnRef.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    const size = loadPanelSize();
    const fit = clampRect({ left: 0, top: 0, width: size.w, height: size.h });
    let top = b.bottom + 4;
    if (top + fit.height > window.innerHeight - PANEL_MARGIN) {
      const above = b.top - 4 - fit.height;
      if (above >= PANEL_MARGIN) top = above;
    }
    setRect(clampRect({ left: b.right - fit.width, top, width: fit.width, height: fit.height }));
  }, [open]);

  // Keep the panel inside the viewport when the window is resized.
  useEffect(() => {
    if (!open) return;
    const onResize = () => setRect((r) => (r ? clampRect(r) : r));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (
        panelRef.current?.contains(e.target as Node) ||
        btnRef.current?.contains(e.target as Node)
      ) return;
      setOpen(false);
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  // Partners see no comments (and no marker) while the document is with CRAF'd or finished.
  if (!enabled || (role === "partner" && !editable)) return null;

  const list = commentsFor(section, itemId ?? null);
  // Replies are threaded beneath their parent; they don't count as top-level comments.
  const allReplies = list.filter((c) => c.parent_id !== null);
  // Resolved comments are hidden from the main list for both roles.
  // Admins get a collapsed disclosure at the bottom to view and reopen them.
  const mainList = list.filter((c) => c.parent_id === null && !c.resolved);
  const archivedList = list.filter((c) => c.parent_id === null && c.resolved);
  // Badge goes amber while there are open, unacknowledged top-level comments.
  const pendingCount = role === "partner"
    ? mainList.filter((c) => !c.partner_addressed).length
    : mainList.length;

  // Partners only see the affordance when a comment already exists — they can't
  // create one, so an empty "add" trigger would be meaningless.
  if (readOnly && mainList.length === 0) return null;

  const lc = labels.reportUiComments;
  const triggerLabel = mainList.length
    ? (mainList.length > 1 ? lc.countMany : lc.countOne).replace("{count}", String(mainList.length))
    : lc.addComment;

  async function submit() {
    const body = draft.trim();
    if (isBlank(body)) return;
    setBusy(true);
    try { await add(section, itemId ?? null, body); setDraft(""); }
    finally { setBusy(false); }
  }

  async function submitReply(parentId: number) {
    const body = replyDraft.trim();
    if (isBlank(body)) return;
    setReplyBusy(true);
    try {
      await add(section, itemId ?? null, body, parentId);
      setReplyDraft("");
      setOpenReplyId(null);
    } finally {
      setReplyBusy(false);
    }
  }

  async function saveEdit(id: number) {
    const body = editDraft.trim();
    if (isBlank(body)) return;
    setEditBusy(true);
    try {
      await updateBody(id, body);
      setEditingId(null);
    } finally {
      setEditBusy(false);
    }
  }

  return (
    <span className="relative inline-flex align-middle">
      <Hint label={triggerLabel}>
        <button aria-label={triggerLabel}
          ref={btnRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={cn(
            "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs transition-colors",
            pendingCount > 0
              ? "border-crafd-yellow-400 bg-crafd-yellow-100 text-crafd-grey-800 hover:bg-crafd-yellow-200"
              : mainList.length > 0
              ? "border-border bg-muted/50 text-muted-foreground hover:bg-muted"
              : "border-transparent text-muted-foreground/50 hover:text-muted-foreground hover:border-border"
          )}
        >
          {mainList.length > 0 ? <MessageSquare className="size-3.5" /> : <MessageSquarePlus className="size-3.5" />}
          {mainList.length > 0 && <span className="tabular-nums font-medium">{mainList.length}</span>}
        </button>
      </Hint>

      {open && rect && typeof document !== "undefined" && createPortal(
        <>
          <div
            ref={panelRef}
            className="fixed z-50 flex flex-col rounded-lg border bg-popover shadow-lg text-popover-foreground"
            style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
          >
            {/* Drag handle */}
            <div
              className="shrink-0 cursor-move select-none touch-none border-b px-3 py-1.5"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                dragRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const d = dragRef.current;
                if (!d) return;
                setRect((r) => (r ? clampRect({ ...r, left: e.clientX - d.dx, top: e.clientY - d.dy }) : r));
              }}
              onPointerUp={() => { dragRef.current = null; }}
              onPointerCancel={() => { dragRef.current = null; }}
            >
              <span className="text-xs font-medium text-muted-foreground">{lc.title}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
              {mainList.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2 text-center">{lc.empty}</p>
              ) : (
                mainList.map((c) => {
                  const replies = allReplies.filter((r) => r.parent_id === c.id);
                  return (
                    <div key={c.id} className={cn("rounded-md border px-2.5 py-2 text-xs", c.partner_addressed ? "bg-muted/40 opacity-70" : "bg-card")}>
                      {role === "admin" && c.author_role === "admin" && editingId === c.id ? (
                        <div className="space-y-1">
                          <RichTextEditor
                            value={editDraft}
                            onChange={setEditDraft}
                            tools={COMMENT_TOOLS}
                            autoFocus
                            onSubmit={() => saveEdit(c.id)}
                            className="text-xs [--rte-min-height:56px]"
                          />
                          <div className="flex items-center justify-between">
                            <button type="button" className="text-xs text-muted-foreground hover:text-foreground transition-colors" onClick={() => setEditingId(null)}>
                              {lc.cancel}
                            </button>
                            <Button size="sm" className="h-6 text-xs" onClick={() => saveEdit(c.id)} disabled={editBusy || isBlank(editDraft)}>
                              {editBusy ? <Loader2 className="size-3 animate-spin" /> : lc.save}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <>
                                                    <CommentBody html={c.body} />
                          <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
                            <span>
                              {formatDate(c.created_at)}
                              {c.partner_addressed && ` · ${lc.addressedBy.replace("{name}", c.partner_long_name ?? c.partner_short_name ?? lc.partnerFallback)}`}
                            </span>
                            {role === "partner" ? (
                              c.partner_addressed ? (
                                <Button size="sm" variant="outline" className="h-5 px-1.5 gap-1 text-xs" onClick={() => setAddressed(c.id, false)}>
                                  <RotateCcw className="size-3" /> {lc.undo}
                                </Button>
                              ) : (
                                <Button size="sm" className="h-5 px-1.5 gap-1 text-xs" onClick={() => setAddressed(c.id, true)}>
                                  <Check className="size-3" /> {lc.markAddressed}
                                </Button>
                              )
                            ) : (
                              <span className="flex items-center gap-1.5">
                                {c.author_role === "admin" && (
                                  <button type="button" onClick={() => { setEditingId(c.id); setEditDraft(c.body); }} disabled={readOnly} className="hover:text-foreground transition-colors disabled:opacity-40">
                                    {lc.edit}
                                  </button>
                                )}
                                <Button size="sm" variant="outline" className="h-5 px-1.5 text-xs" onClick={() => setResolved(c.id, true)} disabled={readOnly}>
                                  {lc.resolve}
                                </Button>
                                <Hint label={readOnly ? undefined : lc.delete} disabled>
                                  <button aria-label="Delete" type="button" onClick={() => remove(c.id)} disabled={readOnly} className="enabled:hover:text-destructive transition-colors disabled:opacity-40 disabled:cursor-default">
                                    <Trash2 className="size-3.5" />
                                  </button>
                                </Hint>
                              </span>
                            )}
                          </div>
                        </>
                      )}
                      {/* Replies */}
                      {replies.length > 0 && (
                        <div className="mt-2 space-y-1.5 border-l-2 border-border pl-2.5">
                          {replies.map((r) => (
                            <div key={r.id}>
                              {editingId === r.id ? (
                                <div className="space-y-1">
                                  <RichTextEditor
                                    value={editDraft}
                                    onChange={setEditDraft}
                                    tools={COMMENT_TOOLS}
                                    autoFocus
                                    onSubmit={() => saveEdit(r.id)}
                                    className="text-xs [--rte-min-height:44px]"
                                  />
                                  <div className="flex items-center justify-between">
                                    <button type="button" className="text-xs text-muted-foreground hover:text-foreground transition-colors" onClick={() => setEditingId(null)}>
                                      {lc.cancel}
                                    </button>
                                    <Button size="sm" className="h-6 text-xs" onClick={() => saveEdit(r.id)} disabled={editBusy || isBlank(editDraft)}>
                                      {editBusy ? <Loader2 className="size-3 animate-spin" /> : lc.save}
                                    </Button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <CommentBody html={r.body} className="text-xs" />
                                  <div className="mt-0.5 flex items-center justify-between text-xs text-muted-foreground">
                                    <span>{r.author_role === "admin" ? lc.authorCrafd : (r.author ?? lc.authorPartner)} · {formatDate(r.created_at)}</span>
                                    {((role === "partner" && r.author_role === "partner") || (role === "admin" && r.author_role === "admin" && !readOnly)) && (
                                      <span className="flex items-center gap-1.5">
                                        <button type="button" className="hover:text-foreground transition-colors disabled:opacity-40" onClick={() => { setEditingId(r.id); setEditDraft(r.body); }}>
                                          {lc.edit}
                                        </button>
                                        <Hint label={lc.delete}>
                                          <button aria-label="Delete" type="button" onClick={() => remove(r.id)} className="hover:text-destructive transition-colors">
                                            <Trash2 className="size-3" />
                                          </button>
                                        </Hint>
                                      </span>
                                    )}
                                  </div>
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {/* Reply affordance — not gated by readOnly; replying stays open once a partner marks it addressed */}
                      <div className="mt-1.5">
                        {openReplyId === c.id ? (
                          <div className="space-y-1">
                            <RichTextEditor
                              value={replyDraft}
                              onChange={setReplyDraft}
                              placeholder={lc.replyPlaceholder}
                              tools={COMMENT_TOOLS}
                              autoFocus
                              onSubmit={() => submitReply(c.id)}
                              className="text-xs [--rte-min-height:44px]"
                            />
                            <div className="flex items-center justify-between">
                              <button
                                type="button"
                                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                                onClick={() => { setOpenReplyId(null); setReplyDraft(""); }}
                              >
                                {lc.cancel}
                              </button>
                              <Button size="sm" className="h-6 text-xs" onClick={() => submitReply(c.id)} disabled={replyBusy || isBlank(replyDraft)}>
                                {replyBusy ? <Loader2 className="size-3 animate-spin" /> : lc.reply}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                            onClick={() => { setOpenReplyId(c.id); setReplyDraft(""); }}
                          >
                            {lc.reply}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              {role === "admin" && archivedList.length > 0 && (
                <div className="border-t pt-2">
                  <button
                    type="button"
                    onClick={() => setArchivedOpen((o) => !o)}
                    className="w-full text-left text-xs text-muted-foreground hover:text-foreground transition-colors px-0.5 py-0.5"
                  >
                    {archivedOpen ? "▾" : "▸"} {lc.resolvedCount.replace("{count}", String(archivedList.length))}
                  </button>
                  {archivedOpen && (
                    <div className="mt-1.5 space-y-1.5">
                      {archivedList.map((c) => (
                        <div key={c.id} className="rounded-md border px-2.5 py-2 text-xs bg-muted/40 opacity-70">
                          <CommentBody html={c.body} className="text-muted-foreground" />
                          <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
                            <span>{formatDate(c.created_at)}</span>
                            <Button size="sm" variant="outline" className="h-5 px-1.5 gap-1 text-xs" onClick={() => setResolved(c.id, false)} disabled={readOnly}>
                              <RotateCcw className="size-3" /> {lc.reopen}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            {!readOnly && (
              <div className="shrink-0 border-t p-2.5 space-y-2">
                <RichTextEditor
                  value={draft}
                  onChange={setDraft}
                  placeholder={lc.addPlaceholder}
                  tools={COMMENT_TOOLS}
                  onSubmit={submit}
                  className="text-xs [--rte-min-height:56px]"
                />
                <div className="flex justify-end">
                  <Button size="sm" className="h-7 text-xs" onClick={submit} disabled={busy || isBlank(draft)}>
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : lc.submit}
                  </Button>
                </div>
              </div>
            )}
            {/* Resize handle (bottom-right corner) */}
            <Hint label={lc.resize}>
              <div aria-label="Resize"
                className="absolute bottom-0 right-0 size-3 cursor-se-resize touch-none"
                aria-hidden
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  resizeRef.current = { x: e.clientX, y: e.clientY, w: rect.width, h: rect.height };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const st = resizeRef.current;
                  if (!st) return;
                  setRect((r) => {
                    if (!r) return r;
                    // Grow/shrink from the bottom-right corner; the top-left stays put
                    // and the far edges stop at the viewport margin.
                    const maxW = window.innerWidth - PANEL_MARGIN - r.left;
                    const maxH = window.innerHeight - PANEL_MARGIN - r.top;
                    return {
                      ...r,
                      width: clampNum(st.w + e.clientX - st.x, Math.min(PANEL_MIN_W, maxW), maxW),
                      height: clampNum(st.h + e.clientY - st.y, Math.min(PANEL_MIN_H, maxH), maxH),
                    };
                  });
                }}
                onPointerUp={() => {
                  resizeRef.current = null;
                  const r = rectRef.current;
                  if (r) savePanelSize(r.width, r.height);
                }}
                onPointerCancel={() => { resizeRef.current = null; }}
              >
                <svg viewBox="0 0 16 16" className="size-3 text-muted-foreground/60" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M6 14 14 6M10 14l4-4" />
                </svg>
              </div>
            </Hint>
          </div>
        </>,
        document.body
      )}
    </span>
  );
}
