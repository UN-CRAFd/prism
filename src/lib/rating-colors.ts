// Rating badge colours — one shared ramp for every 1–5 rating in the platform:
// survey ratings (assessment) and risk likelihood / impact / risk level.
//
// A slight single-hue ramp in CRAF'd light orange: a little stronger per step
// from 1 to 5, showing "more" without implying good or bad. Deliberately no
// green/red and no stand-out middle — such colours nudge partners' answers
// toward the "right-looking" ones. Text stays dark on every step so all values
// read equally well.
export interface RatingColors { bg: string; text: string; border: string }

export const RATING_RAMP: Record<number, RatingColors> = {
  1: { bg: "bg-crafd-yellow-100", text: "text-crafd-grey-900", border: "border-crafd-yellow-300" },
  2: { bg: "bg-crafd-yellow-150", text: "text-crafd-grey-900", border: "border-crafd-yellow-400" },
  3: { bg: "bg-crafd-yellow-200", text: "text-crafd-grey-900", border: "border-crafd-yellow-500" },
  4: { bg: "bg-crafd-yellow-300", text: "text-crafd-grey-900", border: "border-crafd-yellow-600" },
  5: { bg: "bg-crafd-yellow-400", text: "text-crafd-grey-900", border: "border-crafd-yellow" },
};

// Survey ratings (assessment): 1–5 use the ramp; 0 is "N/A – Not applicable this period",
// shown in neutral greys so it never reads as a low rating.
export const ASSESSMENT_COLORS: Record<number, RatingColors> = {
  ...RATING_RAMP,
  0: { bg: "bg-crafd-grey-100", text: "text-crafd-grey-800", border: "border-crafd-grey-200" },
};

// Partner-feedback averages on the admin side (ease of use / satisfaction): unlike the
// ramp above, this one is deliberately red → green, because admins read it as a score and
// it is never shown to partners. Light background plus a left border accent.
export const FEEDBACK_RATING_COLORS: Record<number, { bg: string; borderLeft: string }> = {
  1: { bg: "bg-red-100", borderLeft: "border-l-red-400" },
  2: { bg: "bg-orange-100", borderLeft: "border-l-orange-400" },
  3: { bg: "bg-yellow-100", borderLeft: "border-l-yellow-400" },
  4: { bg: "bg-lime-100", borderLeft: "border-l-lime-400" },
  5: { bg: "bg-green-100", borderLeft: "border-l-green-400" },
};
