"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MAX_WORD_LIMIT, WORD_LIMITS, WORD_LIMIT_SECTIONS, SECTION_PRODOC_NARRATIVES,
  defaultWordLimit, isVariantWordLimitKey, narrativeLimitKey,
} from "@/lib/limits";
import type { ReportVariant } from "@/lib/report-variant";
import { mergeScoped, type SettingsScope } from "@/components/admin/settings-scope";
import { invalidateWordLimits } from "@/lib/use-word-limits";
import { baseLabels, flattenLabelLeaves } from "@/lib/labels";
import { cn, LINK_CLASS } from "@/lib/utils";

// Word-limit key → the label (dot path) the form shows for that field. Fields without a label of
// their own keep the name registered in lib/limits.ts.
const WORD_LIMIT_LABEL_PATHS: Record<string, string> = {
  "prodoc.project_title": "generalInfo.fields.projectTitle",
  "prodoc.description": "generalInfo.fields.description",
  "key_achievements.achievement": "keyAchievements.columns.achievement",
  "key_achievements.significance": "keyAchievements.columns.significance",
  "partnerships.result": "partnerships.columns.result",
  "results.context": "results.columns.context",
  "results.data_driven_decision": "results.columns.dataDrivenDecision",
  "results.resulting_impact": "results.columns.resultingImpact",
  "lessons_learned.lesson_learned": "lessons.columns.lessonLearned",
  "lessons_learned.adjustment_informed": "lessons.columns.adjustmentInformed",
  "external_coverage.description": "externalCoverage.columns.description",
  "external_coverage.reach_indicator": "externalCoverage.columns.reachIndicator",
  "indicator_data.comment": "indicators.columns.comment",
  "risk_management.risk_description": "risk.columns.riskDescription",
  "risk_management.updated_mitigation": "risk.columns.updatedMitigation",
  "testimonials.leadership_quote": "testimonials.leadershipHeading",
};
const baseLabelText: Record<string, string> = Object.fromEntries(
  flattenLabelLeaves(baseLabels).map((l) => [l.path, l.base])
);

interface NarrativeQuestion {
  id: number;
  narrative_key: string;
  label: string;
}

interface Row { key: string; label: string; section: string }

// Sections that only exist on project updates; not listed for final reports.
const UPDATE_ONLY_SECTIONS = ["HACT", "Justification"];

/** Whether a fixed limit is edited in this scope. "platform": the project document
 *  limits (shared by every report type, always the main storage). "report": the
 *  report / project-update limits of the chosen variant (annual, final or update). */
function shownFor(scope: SettingsScope, variant: ReportVariant, key: string): boolean {
  if (scope !== "report") return !isVariantWordLimitKey(key);
  if (!isVariantWordLimitKey(key)) return false;
  return variant !== "final" || !UPDATE_ONLY_SECTIONS.includes(WORD_LIMITS[key].section);
}

// The parent remounts the editor (key={variant}) when the variant changes, so
// `variant` is fixed for the lifetime of an instance.
export function WordLimitsEditor({ variant = "annual", scope }: { variant?: ReportVariant; scope: SettingsScope }) {
  const platform = scope !== "report"; // "platform" / "prodoc": the project document limits (main set)
  const storeVariant: ReportVariant = platform ? "annual" : variant;
  // Row labels follow the CURRENT labels (this tab's copy: defaults + stored overrides).
  const [labelOverrides, setLabelOverrides] = useState<Record<string, string>>({});
  const rowLabelOf = (key: string, fallback: string): string => {
    const path = WORD_LIMIT_LABEL_PATHS[key];
    if (!path) return fallback;
    const text = labelOverrides[path] ?? baseLabelText[path];
    if (!text) return fallback;
    return key === "risk_management.risk_description" ? `${text} (new risks)` : text;
  };
  const [questions, setQuestions] = useState<NarrativeQuestion[]>([]);
  // values: what is in the inputs (strings, for controlled inputs)
  const [values, setValues] = useState<Record<string, string>>({});
  // savedValues: what the server last held — compared against to enable Save
  const [savedValues, setSavedValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Every registered field plus the (admin-managed) ProDoc narrative questions.
  const rows: Row[] = useMemo(() => {
    const fixed = Object.entries(WORD_LIMITS)
      .filter(([key]) => shownFor(scope, variant, key))
      .map(([key, def]) => ({ key, label: rowLabelOf(key, def.label), section: def.section }));
    const narratives = questions.map((q) => ({
      key: narrativeLimitKey(q.narrative_key),
      label: q.label,
      section: SECTION_PRODOC_NARRATIVES,
    }));
    return [...fixed, ...narratives];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions, scope, variant, labelOverrides]);

  useEffect(() => {
    // Narrative-question limits are ProDoc limits: only the platform scope lists them.
    const narrativesReq: Promise<unknown> = platform
      ? fetch("/api/standard-narratives").then((r) => (r.ok ? r.json() : [])).catch(() => [])
      : Promise.resolve([]);
    Promise.all([
      narrativesReq,
      fetch(`/api/admin/settings/word-limits?variant=${storeVariant}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
      fetch(`/api/admin/settings/labels?variant=${storeVariant}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ]).then(([qs, data, labelData]) => {
      const flat: Record<string, string> = {};
      for (const leaf of flattenLabelLeaves((labelData as { overrides?: unknown }).overrides ?? {})) flat[leaf.path] = leaf.base;
      setLabelOverrides(flat);
      const qList: NarrativeQuestion[] = Array.isArray(qs) ? qs : [];
      setQuestions(qList);
      const overrides = ((data as { overrides?: Record<string, number> }).overrides ?? {});
      const init: Record<string, string> = {};
      const fixedKeys = Object.keys(WORD_LIMITS).filter((key) => shownFor(scope, variant, key));
      for (const key of [...fixedKeys, ...qList.map((q) => narrativeLimitKey(q.narrative_key))]) {
        init[key] = String(overrides[key] ?? defaultWordLimit(key));
      }
      setValues(init);
      setSavedValues(init);
      setLoading(false);
    });
  }, [scope, variant, platform, storeVariant]);

  const differsFromDefault = (key: string) => {
    const v = parseInt(values[key] ?? "", 10);
    return !isNaN(v) && v !== defaultWordLimit(key);
  };

  const reset = (key: string) => {
    setValues((prev) => ({ ...prev, [key]: String(defaultWordLimit(key)) }));
    setSaveSuccess(false);
  };

  const anyChanged = rows.some((r) => {
    const cur = parseInt(values[r.key] ?? "", 10);
    const saved = parseInt(savedValues[r.key] ?? "", 10);
    return !isNaN(cur) && !isNaN(saved) && cur !== saved;
  });

  async function handleSave() {
    setSaving(true);
    setSaveError(null);
    setSaveSuccess(false);

    const limits: Record<string, number> = {};
    for (const r of rows) {
      const v = parseInt(values[r.key] ?? "", 10);
      if (!Number.isInteger(v) || v <= 0 || v > MAX_WORD_LIMIT) {
        setSaveError(`"${r.label}" (${r.section}) must be a whole number from 1 to ${MAX_WORD_LIMIT.toLocaleString("en-US")}.`);
        setSaving(false);
        return;
      }
      limits[r.key] = v;
    }

    try {
      // The platform and report (annual) editors share one stored object and the PUT
      // replaces all of it, so read the current value again and replace only this
      // scope's keys. Keys of the other scope are kept exactly as stored (and, for
      // final / update, only report-form keys are sent: the server rejects shared ones).
      const cur = await fetch(`/api/admin/settings/word-limits?variant=${storeVariant}`);
      if (!cur.ok) { setSaveError("Could not read the stored limits; nothing was saved."); return; }
      const stored = ((await cur.json()).overrides ?? {}) as Record<string, number>;
      const mine = new Set(rows.map((r) => r.key));
      const scopeKeys = (key: string) => (platform ? !isVariantWordLimitKey(key) : isVariantWordLimitKey(key));
      const kept = Object.fromEntries(
        Object.entries(stored).filter(([k]) => !scopeKeys(k) && (storeVariant === "annual" || isVariantWordLimitKey(k)))
      );
      // `kept` holds the other scope's keys; this scope's keys come from `limits`, but a
      // key of this scope that is no longer listed (e.g. a deleted narrative question)
      // is left as stored rather than silently dropped.
      const orphans = Object.fromEntries(
        Object.entries(stored).filter(([k]) => scopeKeys(k) && !mine.has(k) && (storeVariant === "annual" || isVariantWordLimitKey(k)))
      );
      const toSend = mergeScoped<number>({ ...kept, ...orphans }, limits, (k) => mine.has(k));
      const res = await fetch("/api/admin/settings/word-limits", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limits: toSend, variant: storeVariant }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(data?.error ?? "Failed to save.");
        return;
      }
      const newSaved: Record<string, string> = {};
      for (const [k, v] of Object.entries(limits)) newSaved[k] = String(v);
      setSavedValues(newSaved);
      invalidateWordLimits(); // editors re-read the limits
      setSaveSuccess(true);
    } catch {
      setSaveError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const sections = [...WORD_LIMIT_SECTIONS];

  return (
    <div className="space-y-5">
      {sections.map((section) => {
        const sectionRows = rows.filter((r) => r.section === section);
        if (sectionRows.length === 0) return null;
        return (
          <div key={section} className="space-y-1">
            <h3 className="text-sm font-semibold">{section}</h3>
            {sectionRows.map(({ key, label }) => (
              <div key={key} className="flex items-center gap-3 py-1">
                <span className="flex-1 text-sm">{label}</span>
                <Input
                  type="number"
                  min={1}
                  max={MAX_WORD_LIMIT}
                  className="w-28 text-right tabular-nums"
                  value={values[key] ?? ""}
                  onChange={(e) => {
                    setValues((prev) => ({ ...prev, [key]: e.target.value }));
                    setSaveSuccess(false);
                  }}
                />
                <span className="text-xs text-muted-foreground w-28 shrink-0">
                  default {(defaultWordLimit(key) ?? 0).toLocaleString("en-US")}
                </span>
                <span className="w-10 shrink-0">
                  {differsFromDefault(key) && (
                    <button className={cn("text-xs", LINK_CLASS)} onClick={() => reset(key)}>
                      Reset
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        );
      })}

      <div className="flex items-center gap-3 pt-2">
        <Button onClick={handleSave} disabled={saving || !anyChanged}>
          {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
          Save
        </Button>
        {saveError && (
          <span className="flex items-center gap-1.5 text-sm text-red-700">
            <AlertCircle className="size-4 shrink-0" />
            {saveError}
          </span>
        )}
        {saveSuccess && !saveError && (
          <span className="flex items-center gap-1.5 text-sm text-green-700">
            <CheckCircle2 className="size-4 shrink-0" />
            Saved.
          </span>
        )}
      </div>
    </div>
  );
}
