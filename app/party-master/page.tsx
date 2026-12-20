import { Suspense } from "react";
import LedgerWorkspace from "@/components/LedgerWorkspace";

export default function Page() {
  return <Suspense fallback={<p>Loading workspace...</p>}><LedgerWorkspace master={true} /></Suspense>;
}
