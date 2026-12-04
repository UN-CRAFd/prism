import type { Metadata } from "next";
import { Roboto } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { getLabelOverrides } from "@/lib/label-settings";
import { applyLabelOverrides } from "@/lib/labels";
import { getOptionOverrides } from "@/lib/option-settings";
import { applyOptionOverrides } from "@/lib/options";
import { ScrollFadeObserver } from "@/components/ui/scroll-fade-observer";
import { getHiddenReportSections } from "@/lib/section-settings";
import { setHiddenReportSections } from "@/lib/report-sections";

const roboto = Roboto({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-roboto",
  display: "swap",
});

// Rendered per-request so admin label overrides (read from the DB in the layout
// below) are always current — otherwise statically-prerendered pages would bake
// in the build-time labels and never reflect changes.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "CRAF'd | PRISM",
  description:
    "Complex Risk Analytics Fund'd - Partner Reporting & Administration Platform",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Load admin label overrides once per full page render: patch the server-side
  // labels singleton (for SSR) and inject the same overrides as a global so the
  // client patches its copy before hydration — server and client render match.
  // Final reports and project updates have their own copy of the report-form
  // labels and dropdowns (lib/report-variant.ts); they are injected alongside
  // and switched in on the client while such a document is open.
  const [labelOverrides, optionOverrides, finalLabels, updateLabels, finalOptions, updateOptions, hiddenSections] = await Promise.all([
    getLabelOverrides(),
    getOptionOverrides(),
    getLabelOverrides("final"),
    getLabelOverrides("update"),
    getOptionOverrides("final"),
    getOptionOverrides("update"),
    getHiddenReportSections(),
  ]);
  applyLabelOverrides(labelOverrides);
  applyOptionOverrides(optionOverrides);
  setHiddenReportSections(hiddenSections);
  // `<` is escaped so the JSON can never break out of the script tag.
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
  const variantScript =
    `window.__LABEL_VARIANT_OVERRIDES__=${json({ final: finalLabels, update: updateLabels })};` +
    `window.__OPTION_VARIANT_OVERRIDES__=${json({ final: finalOptions, update: updateOptions })};` +
    `window.__REPORT_HIDDEN_SECTIONS__=${json(hiddenSections)};`;
  const hasLabelOverrides = Object.keys(labelOverrides).length > 0;
  const hasOptionOverrides = Object.keys(optionOverrides).length > 0;

  return (
    <html lang="en" className={`${roboto.variable}`}>
      <body className="antialiased font-roboto">
        {hasLabelOverrides && (
          <script
            // Runs at HTML parse time, before the app bundle evaluates labels.ts.
            // `<` is escaped so the JSON can never break out of the script tag.
            dangerouslySetInnerHTML={{
              __html: `window.__LABEL_OVERRIDES__=${JSON.stringify(labelOverrides).replace(/</g, "\\u003c")}`,
            }}
          />
        )}
        {hasOptionOverrides && (
          <script
            // Same pre-hydration trick for dropdown options (see lib/options.ts).
            dangerouslySetInnerHTML={{
              __html: `window.__OPTION_OVERRIDES__=${JSON.stringify(optionOverrides).replace(/</g, "\\u003c")}`,
            }}
          />
        )}
        <script dangerouslySetInnerHTML={{ __html: variantScript }} />
        <AuthProvider>{children}</AuthProvider>
        <ScrollFadeObserver />
      </body>
    </html>
  );
}
