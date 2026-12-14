"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  MAX_WORD_LIMIT, WORD_LIMITS, WORD_LIMIT_SECTIONS, SECTION_PRODOC_NARRATIVES,
  defaultWordLimit, isVariantWordLimitKey, narrativeLimitKey,
} from "@/lib/limits";
import type { ReportVariant } from "@/lib/report-variant";
import { mergeScoped, type SettingsScope } from "@/components/admin/settings-scope";
import { entriesFor, type SettingsFilter } from "@/lib/settings-scope";
import type { BlockContext } from "@/components/admin/settings-block";
import { invalidateWordLimits } from "@/lib/use-word-limits";
import labels, { baseLabels, flattenLabelLeaves } from "@/lib/labels";
import { cn, LINK_CLASS } from "@/lib/utils";
import { LockedRegion } from "@/components/admin/settings-lock";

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

// Headless editor for the Word limits block of ONE filter: the project document limits (main copy, plus the
// narrative-question limits) or the report-form limits of one report type's own copy. Which limits are listed
// comes from lib/settings-scope.ts. It reports its unsaved state to the block and saves through the block's
// single Save button.
export function WordLimitsEditor({ filter, ctx, editorId }: { filter: SettingsFilter; ctx: BlockContext; editorId: string }) {
  const { report, register } = ctx;
  const platform = filter === "prodoc"; // the project document limits (main copy)
  const variant: ReportVariant = platform ? "annual" : (filter as ReportVariant);
  const storeVariant: ReportVariant = variant;
  const scope: SettingsScope = platform ? "prodoc" : "report";
  const listedKeys = useMemo(() => new Set(entriesFor(filter, { kind: "wordLimit" }).map((e) => e.key)), [filter]);
  const shownFor = (_scope: SettingsScope, _variant: ReportVariant, key: string) => listedKeys.has(key);
  // Row labels follow the CURRENT labels (this tab's copy: defaults + stored overrides).
  const [labelOverrides, setLabelOverrides] = useState<Record<string, string>>({});
  const rowLabelOf = (key: string, fallback: string): string => {
    const path = WORD_LIMIT_LABEL_PATHS[key];
    if (!path) return fallback;
    const text = labelOverrides[path] ?? baseLabelText[path];
    if (!text) return fallback;
    return key === "risk_management.risk_description" ? labels.adminUiSettings.wordLimitNewRisks.replace("{label}", text) : text;
  };
  const [questions, setQuestions] = useState<NarrativeQuestion[]>([]);
  // values: what is in the inputs (strings, for controlled inputs)
  const [values, setValues] = useState<Record<string, string>>({});
  // savedValues: what the server last held — compared against to enable Save
  const [savedValues, setSavedValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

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
    
  };

  const anyChanged = rows.some((r) => {
    const cur = parseInt(values[r.key] ?? "", 10);
    const saved = parseInt(savedValues[r.key] ?? "", 10);
    return !isNaN(cur) && !isNaN(saved) && cur !== saved;
  });

  const latest = useRef({ values, rows, savedValues });
  latest.current = { values, rows, savedValues };
  const dirtyCount = rows.filter((r) => {
    const cur = parseInt(values[r.key] ?? "", 10);
    const saved = parseInt(savedValues[r.key] ?? "", 10);
    return !isNaN(cur) && !isNaN(saved) && cur !== saved;
  }).length;
  useEffect(() => { report(editorId, dirtyCount, 0); }, [report, editorId, dirtyCount]);

  useEffect(() => {
    return register(editorId, {
      save: async () => {
        const { values, rows } = latest.current;
        const limits: Record<string, number> = {};
        for (const r of rows) {
          const v = parseInt(values[r.key] ?? "", 10);
          if (!Number.isInteger(v) || v <= 0 || v > MAX_WORD_LIMIT) {
            return {
              error: labels.adminUiSettings.wordLimitInvalid
                .replace("{label}", r.label)
                .replace("{section}", r.section)
                .replace("{max}", MAX_WORD_LIMIT.toLocaleString("en-US")),
            };
          }
          limits[r.key] = v;
        }
        try {
          // The project document limits and the annual report-form limits share one stored object and the PUT
          // replaces all of it, so read the current value again and replace only this editor's keys. Other keys
          // are kept exactly as stored (and, for final / update, only report-form keys are sent: the server
          // rejects shared ones).
          const cur = await fetch(`/api/admin/settings/word-limits?variant=${storeVariant}`);
          if (!cur.ok) return { error: labels.adminUiSettings.wordLimitsReadFailed };
          const stored = ((await cur.json()).overrides ?? {}) as Record<string, number>;
          const mine = new Set(rows.map((r) => r.key));
          const scopeKeys = (key: string) => (platform ? !isVariantWordLimitKey(key) : isVariantWordLimitKey(key));
          const kept = Object.fromEntries(
            Object.entries(stored).filter(([k]) => !scopeKeys(k) && (storeVariant === "annual" || isVariantWordLimitKey(k)))
          );
          // A key of this scope that is no longer listed (e.g. a deleted narrative question) is left as stored.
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
          if (!res.ok) return { error: (data as { error?: string })?.error ?? labels.adminUiSettings.saveFailedDot };
          const newSaved: Record<string, string> = {};
          for (const [k, v] of Object.entries(limits)) newSaved[k] = String(v);
          setSavedValues(newSaved);
          invalidateWordLimits(); // editors re-read the limits
          return {};
        } catch {
          return { error: labels.adminUiSettings.networkError };
        }
      },
    });
  }, [register, editorId, storeVariant, platform]);

  if (loading) return <p className="text-sm text-muted-foreground">{labels.common.loading}</p>;

  const sections = [...WORD_LIMIT_SECTIONS];

  return (
    <LockedRegion>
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
                    
                  }}
                />
                <span className="text-xs text-muted-foreground w-28 shrink-0">
                  {labels.adminUiSettings.wordLimitDefault.replace("{count}", (defaultWordLimit(key) ?? 0).toLocaleString("en-US"))}
                </span>
                <span className="w-10 shrink-0">
                  {differsFromDefault(key) && (
                    <button className={cn("text-xs", LINK_CLASS)} onClick={() => reset(key)}>
                      {labels.adminUiSettings.reset}
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
    </LockedRegion>
  );
}
