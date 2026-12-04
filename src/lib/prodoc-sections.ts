import labels from "@/lib/labels";

export const PRODOC_SECTIONS: { value: string; label: string; muted?: boolean; adminOnly?: boolean; hidden?: boolean }[] = [
  { value: "general", get label() { return labels.sections.general; } },
  { value: "narratives", get label() { return labels.sections.narratives; } },
  { value: "sdg", get label() { return labels.sections.sdg; }, hidden: true }, // hidden for now
  { value: "workplan", get label() { return labels.sections.workplan; } },
  { value: "indicators", get label() { return labels.sections.indicators; } },
  { value: "risk", get label() { return labels.sections.risk; } },
  // Same "Budget" label as the report editor (labels.sections.expenditure); it
  // sits after the workplan tab here.
  { value: "expenditure", get label() { return labels.sections.expenditure; } },
  { value: "signatures", get label() { return labels.sections.signatures; }, adminOnly: true },
  { value: "documents", get label() { return labels.sections.documents; } },
  // Last tab: what's still missing, the data-use agreement, print, submit,
  // feedback (components/review-submit-page.tsx). Not a content section, so it
  // has no completion tick.
  { value: "review", get label() { return labels.sections.review; } },
];

export function partnerProdocSections() {
  return PRODOC_SECTIONS.filter((s) => !s.hidden && !s.adminOnly);
}
