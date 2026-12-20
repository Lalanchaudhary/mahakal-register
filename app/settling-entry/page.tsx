"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import LedgerWorkspace from "@/components/LedgerWorkspace";

function Entry() {
  const params = useSearchParams();
  return <LedgerWorkspace key={[params.get("admin"), params.get("party")].join(":")} master={false} />;
}

export default function Page() {
  return <Suspense fallback={<p>Loading workspace...</p>}><Entry /></Suspense>;
}
