"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

/** A small, self-dismissing error toast. `const { toast, showToast } = useErrorToast();`
 *  then render `{toast}` once in the page and call `showToast("message")`. */
export function useErrorToast(durationMs = 7000): { toast: ReactNode; showToast: (message: string) => void } {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismiss = useCallback(() => setMessage(null), []);
  const showToast = useCallback((m: string) => {
    setMessage(m);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), durationMs);
  }, [durationMs]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const toast = message ? (
    <div
      role="alert"
      className="fixed bottom-6 right-6 z-50 flex max-w-sm items-start gap-3 rounded-lg border border-destructive/30 bg-white px-4 py-3 text-sm text-destructive shadow-lg"
    >
      <span className="min-w-0 flex-1">{message}</span>
      <button type="button" onClick={dismiss} aria-label="Dismiss" className="shrink-0 text-muted-foreground hover:text-foreground">
        <X className="size-4" />
      </button>
    </div>
  ) : null;
  return { toast, showToast };
}
