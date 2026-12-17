"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Eye } from "lucide-react";
import { Notice } from "@/components/ui/notice";
import { LoadingState } from "@/components/admin/shared";
import { PartnerHomeView } from "@/components/partner/partner-home-view";
import { PLAIN_LINK_CLASS } from "@/lib/utils";
import labels from "@/lib/labels";

interface PartnerRow {
  id: number;
  short_name: string;
  long_name: string | null;
}

// Admin "Preview as partner": the partner's Home exactly as they see it (the same view component,
// fed by the admin-only as_partner param), read-only: rows are not clickable and nothing is saved.
export default function PartnerPreviewPage() {
  const params = useParams<{ id: string }>();
  const partnerId = Number(params.id);
  const [partner, setPartner] = useState<PartnerRow | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/partners")
      .then((r) => r.json())
      .then((rows: PartnerRow[]) => {
        if (cancelled) return;
        const found = Array.isArray(rows) ? rows.find((p) => p.id === partnerId) : undefined;
        setPartner(found ?? null);
        setState(found ? "ready" : "missing");
      })
      .catch(() => { if (!cancelled) setState("missing"); });
    return () => { cancelled = true; };
  }, [partnerId]);

  // Same ids a real partner login carries, so lead / implementing roles come out the same.
  const identity = useMemo(
    () => (partner ? { id: partner.short_name, name: partner.short_name, organization: partner.short_name } : null),
    [partner]
  );

  const t = labels.adminPagesPartnerPreview;
  const back = <Link href="/admin/partners" className={PLAIN_LINK_CLASS}>{t.backToPartners}</Link>;

  if (state === "loading") return <LoadingState className="py-16" />;
  if (state === "missing" || !partner || !identity) {
    return (
      <div className="px-8 py-8">
        <Notice variant="error" action={back}>{t.notFound}</Notice>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-full">
      <Notice variant="info" icon={<Eye />} action={back} className="rounded-none border-x-0 border-t-0 py-2">
        {t.previewingAs.replace("{name}", partner.long_name || partner.short_name)}
      </Notice>
      <PartnerHomeView user={identity} asPartnerId={partner.id} preview />
    </div>
  );
}
