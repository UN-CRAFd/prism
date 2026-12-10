"use client";

import { useAuth } from "@/lib/auth-context";
import { PartnerHomeView } from "@/components/partner/partner-home-view";

export default function PartnerHomePage() {
  const { user } = useAuth();
  return <PartnerHomeView user={user} />;
}
