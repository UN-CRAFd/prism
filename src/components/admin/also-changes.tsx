import { AlertTriangle } from "lucide-react";
import labels from "@/lib/labels";
import { filterLabel, type SettingsFilter } from "@/lib/settings-scope";

/** Warning shown under / next to a setting whose stored value is also shown (and changed) in other filters. */
export function AlsoChanges({ filters }: { filters: SettingsFilter[] }) {
  if (filters.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-amber-700">
      <AlertTriangle size={14} className="shrink-0" aria-hidden />
      {labels.adminUiSettings.alsoChanges.replace("{filters}", filters.map(filterLabel).join(", "))}
    </span>
  );
}
