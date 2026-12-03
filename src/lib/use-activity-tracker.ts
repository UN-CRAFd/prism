"use client";

import { useEffect, useRef } from "react";

const THROTTLE_MS = 30_000;
const EVENTS = ["mousemove", "wheel", "scroll", "mousedown", "click", "keydown", "touchstart"] as const;

// Calls `onActivity` when the user interacts with the page (mouse move, wheel/scroll, click,
// key press, touch), at most once per 30 s, and only while the tab is visible. Used by the
// editors to reset the inactivity clock, so reviewing a document counts as active.
// `enabled` should be true only while the editing lock is held: once the session has ended,
// activity must not bring it back (the user clicks "Start editing" as before).
export function useActivityTracker(onActivity: () => void, enabled: boolean) {
  const callbackRef = useRef(onActivity);
  callbackRef.current = onActivity;

  useEffect(() => {
    if (!enabled) return;
    let last = 0;
    function handle() {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last < THROTTLE_MS) return;
      last = now;
      callbackRef.current();
    }
    const opts: AddEventListenerOptions = { passive: true, capture: true };
    for (const e of EVENTS) window.addEventListener(e, handle, opts);
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, handle, opts);
    };
  }, [enabled]);
}
