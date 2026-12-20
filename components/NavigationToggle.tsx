"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

export default function NavigationToggle({ focused }: { focused: boolean }) {
  const toggleLabel = focused ? "Show Navigation" : "Hide Navigation";
  function toggleNavigation() {
    const url = new URL(window.location.href);
    if (focused) url.searchParams.delete("focus");
    else url.searchParams.set("focus", "1");
    window.history.replaceState(null, "", url);
  }
  return <button type="button" className="rounded p-2 text-slate-700 hover:bg-blue-100" title={toggleLabel} aria-label={toggleLabel} onClick={toggleNavigation}>
    {focused ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
  </button>;
}
