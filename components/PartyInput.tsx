"use client";

import { useState, type RefObject } from "react";
import { suggestions, normalizeParty, partyKey } from "@/lib/ledger";

const input = "min-w-0 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100";

export function PartyInput({ names, value, change, choose, focus, label, above }: {
  names: string[]; value: string; change: (name: string) => void; choose: (name: string) => void;
  focus: RefObject<HTMLInputElement | null>; label: string; above?: boolean;
}) {
  const [prefix, setPrefix] = useState("");
  const [index, setIndex] = useState(0);
  const matches = suggestions(names, prefix);
  const close = () => { setPrefix(""); setIndex(0); };
  function select(name: string) {
    close();
    change(name);
    choose(name);
  }
  return <div className="relative">
    <input ref={focus} className={input} aria-label={label} placeholder={label} autoComplete="off"
      value={value} onBlur={close} onChange={e => {
        const text = e.target.value.toUpperCase();
        change(text); setPrefix(text); setIndex(0);
      }} onKeyDown={e => {
        if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return;
        if (e.key === "Escape" && !matches.length) return;
        const decision = partyKey(e.key, value, prefix, matches, index, names.includes(normalizeParty(value)));
        if (!decision) return;
        e.preventDefault();
        if (decision.kind === "close") close();
        else if (decision.kind === "select") {
          if (!e.repeat) select(decision.name);
        } else {
          setIndex(decision.index);
          if (decision.kind === "complete") {
            change(decision.name);
            if (matches.length === 1) close();
          }
        }
      }} />
    {matches.length > 0 && <div className={(above ? "bottom-full mb-1" : "top-full mt-1") + " absolute left-0 z-30 max-h-48 w-full min-w-44 overflow-auto rounded-md border border-slate-200 bg-white shadow-lg"}>
      {matches.length > 1 && <p className="px-3 py-1 text-xs text-slate-500">Tab cycles · Enter selects</p>}
      {matches.map((name, i) => <button key={name} type="button" tabIndex={-1}
        ref={node => { if (node && i === index) node.scrollIntoView({ block: "nearest" }); }}
        onMouseDown={e => e.preventDefault()} onClick={() => select(name)}
        className={"block w-full break-words px-3 py-2 text-left text-sm hover:bg-blue-100 " + (i === index ? "bg-blue-50 font-bold text-blue-800" : "")}>{name}</button>)}
    </div>}
  </div>;
}

