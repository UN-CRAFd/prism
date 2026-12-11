"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bold, Italic, Underline, List, ListOrdered, Link2, Table as TableIcon, Image as ImageIcon, Loader2, BetweenHorizontalEnd, BetweenVerticalEnd, Rows3, Columns3 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useReadOnly } from "@/components/ui/read-only-context";
import { sanitizePastedHtml, toDisplayHtml, toWikiDisplayHtml } from "@/lib/richtext";
import { wordCount } from "@/lib/word-count";
import { WordCountDisplay } from "@/components/ui/word-counter";
import { Hint } from "@/components/ui/hint";
import { UploadSuccess, useUploadSuccess } from "@/components/ui/upload-status";

// ── Rich-text editor ───────────────────────────────────────────────────────────
// A minimal, dependency-free contentEditable editor for the project-document
// narrative + description fields. Emits HTML (stored in the same TEXT columns).
// Formatting via the native execCommand API — deprecated but universally
// supported and sufficient for bold/italic/underline, lists and links here.
//
// Not a fully controlled input: innerHTML is only re-synced when the incoming
// `value` diverges from what we last emitted (e.g. a different project loads),
// so typing never resets the caret. Inherits read-only from ReadOnlyProvider.

type ToolButton = {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  command: "bold" | "italic" | "underline" | "insertUnorderedList" | "insertOrderedList" | "createLink" | "insertTable";
};

const BUTTONS: ToolButton[] = [
  { icon: Bold, label: "Bold", command: "bold" },
  { icon: Italic, label: "Italic", command: "italic" },
  { icon: Underline, label: "Underline", command: "underline" },
  { icon: List, label: "Bullet list", command: "insertUnorderedList" },
  { icon: ListOrdered, label: "Numbered list", command: "insertOrderedList" },
  { icon: Link2, label: "Insert link", command: "createLink" },
  { icon: TableIcon, label: "Insert table", command: "insertTable" },
];

// execCommand has no native table command, so we build the markup and insert it.
// A leading header row plus N body rows; every cell seeded with <br> so it has a
// clickable, editable line. The trailing paragraph gives the caret somewhere to
// land below the table.
function tableHtml(cols: number, rows: number): string {
  const cells = (tag: "th" | "td") => Array.from({ length: cols }, () => `<${tag}><br></${tag}>`).join("");
  const head = `<thead><tr>${cells("th")}</tr></thead>`;
  const body = `<tbody>${Array.from({ length: rows }, () => `<tr>${cells("td")}</tr>`).join("")}</tbody>`;
  return `<table>${head}${body}</table><p><br></p>`;
}

// Table row / column operations on the cell the caret is in (plain DOM, no execCommand).
type TableOp = "addRow" | "addCol" | "delRow" | "delCol";
const TABLE_OPS: { op: TableOp; icon: React.ComponentType<{ className?: string }>; label: string }[] = [
  { op: "addRow", icon: BetweenHorizontalEnd, label: "Add row below" },
  { op: "addCol", icon: BetweenVerticalEnd, label: "Add column right" },
  { op: "delRow", icon: Rows3, label: "Delete row" },
  { op: "delCol", icon: Columns3, label: "Delete column" },
];

// The table cell the caret is in, found robustly: in an empty cell the selection's anchor
// is an element (the td / tr) plus an offset, not a text node, so the child at that
// offset (and the one before) are checked too.
function cellFromSelection(root: HTMLElement): HTMLTableCellElement | null {
  const sel = window.getSelection();
  const node = sel?.anchorNode;
  if (!sel || !node || !root.contains(node)) return null;
  const candidates: Node[] = [node];
  if (node.nodeType === Node.ELEMENT_NODE) {
    const kids = node.childNodes;
    if (kids[sel.anchorOffset]) candidates.push(kids[sel.anchorOffset]);
    if (kids[sel.anchorOffset - 1]) candidates.push(kids[sel.anchorOffset - 1]);
  }
  for (const c of candidates) {
    const el = c instanceof Element ? c : c.parentElement;
    const cell = el?.closest("td, th") as HTMLTableCellElement | null;
    if (cell && root.contains(cell)) return cell;
  }
  return null;
}

function newCell(tag: string): HTMLElement {
  const c = document.createElement(tag);
  c.appendChild(document.createElement("br"));
  return c;
}

// Returns the cell the caret should move to afterwards (null when there is none).
// Works for tables with or without <thead>/<th> (e.g. pasted from Word): the header row
// is simply the table's first row; its cells are <th>, every other row's cells are <td>.
function applyTableOp(op: TableOp, cell: HTMLTableCellElement): HTMLTableCellElement | null {
  const row = cell.parentElement as HTMLTableRowElement;
  const table = cell.closest("table") as HTMLTableElement;
  if (!row || !table) return null;
  const rows = Array.from(table.rows);
  const headerRow = rows[0];
  const isHeader = row === headerRow;
  const col = Array.from(row.cells).indexOf(cell);
  if (op === "addRow") {
    const next = document.createElement("tr");
    Array.from(row.cells).forEach(() => next.appendChild(newCell("td")));
    if (!isHeader) {
      row.after(next);
    } else if (table.tBodies[0] && table.tBodies[0] !== row.parentElement) {
      table.tBodies[0].prepend(next);
    } else if (row.parentElement?.nodeName === "THEAD") {
      const body = document.createElement("tbody");
      body.appendChild(next);
      row.parentElement.after(body);
    } else {
      row.after(next);
    }
    return next.cells[0] ?? null;
  } else if (op === "addCol") {
    rows.forEach((r) => {
      const c = newCell(r === headerRow ? "th" : "td");
      const at = r.cells[col];
      if (at) at.after(c);
      else r.appendChild(c);
    });
    return row.cells[col + 1] ?? null;
  } else if (op === "delRow") {
    if (isHeader) {
      // Only the header row left: remove the table (like the last column). Otherwise nothing.
      if (rows.length > 1) return cell;
      table.remove();
      return null;
    }
    const at = rows.indexOf(row);
    const neighbour = rows[at + 1] ?? rows[at - 1];
    row.remove();
    return neighbour?.cells[Math.min(col, neighbour.cells.length - 1)] ?? null;
  } else {
    if (row.cells.length <= 1) {
      table.remove();
      return null;
    }
    rows.forEach((r) => r.cells[col]?.remove());
    return row.cells[Math.min(col, row.cells.length - 1)] ?? null;
  }
}

export function RichTextEditor({
  value,
  onChange,
  placeholder,
  className,
  disabled,
  maxWords,
  onUploadImage,
  tools,
  onSubmit,
  autoFocus,
}: {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  // Word limit (plain text, HTML stripped — see lib/word-count.ts). A counter is shown
  // below the editor and turns red over the limit; it does NOT block typing or saving.
  maxWords?: number;
  // When provided: enables the "Insert image" toolbar button, paste-from-clipboard,
  // and file-drop. The callback receives the File and must return a URL string (the
  // image URL to insert). Without this prop the editor behaves exactly as today.
  onUploadImage?: (file: File) => Promise<string>;
  // When set, only these toolbar commands are offered and pasted content is
  // reduced to plain text, so nothing outside the allowed formatting (lists,
  // tables, images) can sneak in. Omit for the full editor.
  tools?: ToolButton["command"][];
  // Cmd/Ctrl+Enter calls this (e.g. to post a comment).
  onSubmit?: () => void;
  autoFocus?: boolean;
}) {
  const readOnly = useReadOnly();
  const ro = disabled ?? readOnly;
  const ref = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The last HTML we emitted (or initialised with). Guards the sync effect so we
  // don't rewrite innerHTML — and blow away the caret — on our own updates.
  const lastValue = useRef<string>(" ");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadOk = useUploadSuccess();
  const buttons = tools ? BUTTONS.filter((b) => tools.includes(b.command)) : BUTTONS;
  // True while the caret sits in a table cell (shows the row / column buttons).
  const [inTable, setInTable] = useState(false);
  // The last table cell the caret was in. The row / column buttons act on this, not on
  // the live selection, so they still work after the toolbar click moves the selection.
  const cellRef = useRef<HTMLTableCellElement | null>(null);
  const canEditTable = buttons.some((b) => b.command === "insertTable");

  useEffect(() => {
    if (!canEditTable || ro) { cellRef.current = null; setInTable(false); return; }
    const onSelection = () => {
      const node = window.getSelection()?.anchorNode;
      const el = ref.current;
      if (!el) return;
      if (node && el.contains(node)) {
        // Caret inside the editor: it is in a cell, or it is not.
        cellRef.current = cellFromSelection(el);
      } else if (cellRef.current && !(cellRef.current.isConnected && el.contains(cellRef.current))) {
        // Selection is elsewhere (e.g. the toolbar): keep the last cell unless it is gone.
        cellRef.current = null;
      }
      setInTable(cellRef.current !== null);
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, [canEditTable, ro]);

  useEffect(() => {
    if (autoFocus && !ro) ref.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value !== lastValue.current) {
      // Use the wiki-aware display function when image upload is enabled so that
      // images already stored in the content survive re-loading.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      el.innerHTML = onUploadImage ? toWikiDisplayHtml(value) : toDisplayHtml(value);
      lastValue.current = value;
    }
  }, [value]); // onUploadImage is stable per-render; intentionally omitted

  const emit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    let html = el.innerHTML;
    // Normalise the browser's "empty" states so an emptied field stores "".
    if (html === "<br>" || html === "<div><br></div>" || html === "<p><br></p>") html = "";
    lastValue.current = html;
    onChange(html);
  }, [onChange]);

  const exec = (command: ToolButton["command"]) => {
    if (ro) return;
    ref.current?.focus();
    if (command === "createLink") {
      const raw = window.prompt("Link URL", "https://");
      if (!raw) return;
      // Prepend https:// when the user omits a scheme; leave http(s):// and mailto: alone.
      const url = /^(https?:|mailto:)/i.test(raw) ? raw : `https://${raw}`;
      document.execCommand("createLink", false, url);
      // Stamp target="_blank" and title on the anchor the browser just created.
      // Walk up from the selection's container — execCommand leaves the caret inside the new <a>.
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        let node: Node | null = sel.getRangeAt(0).commonAncestorContainer;
        while (node && node.nodeName !== "A") node = node.parentNode;
        if (node?.nodeName === "A") {
          (node as HTMLAnchorElement).target = "_blank";
          (node as HTMLAnchorElement).title = url;
        }
      }
    } else if (command === "insertTable") {
      const cols = Math.min(Math.max(Math.round(Number(window.prompt("Number of columns", "3"))) || 0, 1), 10);
      if (!cols) return;
      const rows = Math.min(Math.max(Math.round(Number(window.prompt("Number of rows (excluding header)", "2"))) || 0, 1), 30);
      if (!rows) return;
      document.execCommand("insertHTML", false, tableHtml(cols, rows));
    } else {
      document.execCommand(command, false);
    }
    emit();
  };

  // Clicking (even an empty) cell always registers it as the current one.
  const trackCell = (target: EventTarget) => {
    if (!canEditTable || ro || !(target instanceof Element)) return;
    const cell = target.closest("td, th") as HTMLTableCellElement | null;
    if (!cell || !ref.current?.contains(cell)) return;
    cellRef.current = cell;
    setInTable(true);
  };

  const tableOp = (op: TableOp) => {
    if (ro) return;
    const cell = (ref.current && cellFromSelection(ref.current)) ?? cellRef.current;
    if (!cell || !cell.isConnected || !ref.current?.contains(cell)) {
      cellRef.current = null;
      setInTable(false);
      return;
    }
    const target = applyTableOp(op, cell);
    // Put the caret somewhere sensible (also keeps the buttons showing).
    ref.current.focus();
    if (target && target.isConnected) {
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      cellRef.current = target;
    } else {
      cellRef.current = null;
      setInTable(false);
    }
    emit();
  };

  const uploadAndInsert = useCallback(async (file: File) => {
    if (!onUploadImage) return;
    setUploading(true);
    setUploadError(null);
    uploadOk.clear();
    try {
      const url = await onUploadImage(file);
      ref.current?.focus();
      document.execCommand("insertHTML", false, `<img src="${url}" alt="">`);
      emit();
      uploadOk.flash();
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }, [onUploadImage, emit, uploadOk]);

  const remaining = maxWords !== undefined ? maxWords - wordCount(value) : null;

  return (
    <div
      className={cn(
        "relative rounded-md border border-input bg-transparent focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px] transition-[color,box-shadow] overflow-hidden",
        ro && "opacity-70",
        className
      )}
    >
      {!ro && (
        <div className="flex items-center gap-0.5 border-b border-input bg-muted/40 px-1.5 py-1">
          {buttons.map((b) => (
            <Hint key={b.command} label={b.label}>
              <button
                type="button"
                // Keep the selection alive: don't let the button steal focus.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => exec(b.command)}
                aria-label={b.label}
                className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              >
                <b.icon className="size-4" />
              </button>
            </Hint>
          ))}
          {canEditTable && inTable && TABLE_OPS.map((t) => (
            <Hint key={t.op} label={t.label}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => tableOp(t.op)}
                aria-label={t.label}
                className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              >
                <t.icon className="size-4" />
              </button>
            </Hint>
          ))}
          {onUploadImage && (
            <>
              <span className="mx-0.5 h-4 w-px bg-input" aria-hidden />
              <Hint label={uploading ? "Uploading…" : "Insert image"} disabled>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  aria-label="Insert image"
                  className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors disabled:opacity-50"
                >
                  {uploading ? <Loader2 className="size-4 animate-spin" /> : <ImageIcon className="size-4" />}
                </button>
              </Hint>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadAndInsert(file);
                  e.target.value = "";
                }}
              />
            </>
          )}
        </div>
      )}
      <div
        ref={ref}
        contentEditable={!ro}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        data-placeholder={placeholder}
        onInput={emit}
        onBlur={emit}
        onKeyDown={(e) => {
          if (onSubmit && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSubmit();
          }
        }}
        onPaste={(e) => {
          if (tools) {
            e.preventDefault();
            document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
            return;
          }
          const items = Array.from(e.clipboardData.items);
          const imageItem = items.find((item) => item.type.startsWith("image/"));
          const file = imageItem?.getAsFile();
          if (file && onUploadImage) {
            e.preventDefault();
            uploadAndInsert(file);
            return;
          }
          // No image upload here: an image in the clipboard is skipped, the text (if any) still goes in.
          // HTML is cleaned down to the editor's own formatting; plain text is left to the browser.
          const html = e.clipboardData.getData("text/html");
          if (!html && !file) return;
          e.preventDefault();
          if (!html) {
            const text = e.clipboardData.getData("text/plain");
            if (text) document.execCommand("insertText", false, text);
            return;
          }
          const clean = sanitizePastedHtml(html);
          if (clean.replace(/<[^>]*>/g, "").trim() === "" && !/<br|<table/i.test(clean)) {
            document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
          } else {
            document.execCommand("insertHTML", false, clean);
          }
          emit();
        }}
        onDragOver={(e) => {
          if (onUploadImage) e.preventDefault();
          else if (Array.from(e.dataTransfer.types).includes("Files")) e.dataTransfer.dropEffect = "none";
        }}
        onDrop={(e) => {
          // Without image upload, dropped files are ignored (nothing is inserted).
          if (!onUploadImage) {
            if (e.dataTransfer.files.length > 0) e.preventDefault();
            return;
          }
          const imageFile = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith("image/"));
          if (!imageFile) return;
          e.preventDefault();
          uploadAndInsert(imageFile);
        }}
        onMouseOver={(e) => {
          if (ro || !(e.target instanceof Element)) return;
          const a = e.target.closest("a[href]") as HTMLAnchorElement | null;
          if (a && !a.title) a.title = "Cmd/Ctrl+click to open";
        }}
        onMouseDown={(e) => trackCell(e.target)}
        onClick={(e) => {
          trackCell(e.target);
          if (!e.metaKey && !e.ctrlKey) return;
          const a = e.target instanceof Element
            ? e.target.closest("a[href]") as HTMLAnchorElement | null
            : null;
          if (!a) return;
          e.preventDefault();
          window.open(a.href, "_blank", "noopener,noreferrer");
        }}
        className={cn(
          "rte-content px-3 py-2 text-sm leading-relaxed outline-none",
          !ro && "cursor-text"
        )}
      />
      {(remaining !== null || uploadError || uploadOk.shown) && !ro && (
        <div className="px-3 pb-2 space-y-0.5 select-none">
          {remaining !== null && (
            <WordCountDisplay used={maxWords! - remaining} max={maxWords!} />
          )}
          <UploadSuccess show={uploadOk.shown} compact />
          {uploadError && (
            <p className="text-xs text-destructive">{uploadError}</p>
          )}
        </div>
      )}
    </div>
  );
}
