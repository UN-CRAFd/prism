import { ExternalLink } from "lucide-react";
import labels from "@/lib/labels";
import { PLAIN_LINK_CLASS } from "@/lib/utils";

/**
 * "MPTFO project <number> ↗" under the breadcrumb in the black header of the document editors.
 * The number links to the MPTF Office Gateway. Renders nothing when the project has no number.
 */
export function MptfoProjectLine({ number }: { number: string | null | undefined }) {
  const n = number?.trim();
  if (!n) return null;
  return (
    <p className="mt-1.5 flex items-center gap-1 text-xs text-neutral-400">
      <span>{labels.common.mptfoProject}</span>
      <a
        href={`https://mptf.undp.org/project/${encodeURIComponent(n)}`}
        target="_blank"
        rel="noopener noreferrer"
        className={PLAIN_LINK_CLASS}
      >
        {n}
      </a>
      <ExternalLink className="size-3 shrink-0 text-neutral-400" aria-hidden />
    </p>
  );
}
