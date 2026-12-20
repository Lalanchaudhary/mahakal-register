"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";

const routes = new Map([["1", "/party-master"], ["5", "/settling-entry"], ["6", "/balance-sheet"]]);

export function Shortcut({ href }: { href: string }) {
  const key = [...routes].find(([, path]) => path === href)?.[0];
  return key ? <kbd className="rounded border border-current px-1 text-xs opacity-80">[{key}]</kbd> : null;
}

type PageKeys = {
  admin?: string;
  focus?: () => void;
  escape?: () => void;
  canLeave?: () => boolean;
};

const PageContext = createContext<RefObject<PageKeys | null> | null>(null);

// Only the active page supplies actions. Cached routes disconnect their layout effects.
export function usePageKeys(actions: PageKeys) {
  const pageRef = useContext(PageContext);
  useLayoutEffect(() => {
    if (!pageRef) return;
    pageRef.current = actions;
    return () => { if (pageRef.current === actions) pageRef.current = null; };
  }, [pageRef, actions]);
}

const editor = 'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [aria-autocomplete]';
const modal = 'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"], [aria-label="Close navigation overlay"]';

export function WorkspaceKeys({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pageRef = useRef<PageKeys | null>(null);
  useEffect(() => {
    function listen(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
          event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      const key = event.code?.startsWith("Numpad") ? event.code.slice(6) : event.key;
      const path = routes.get(key);
      const actions = pageRef.current;
      if (!path && !(key === "Escape" && actions?.escape)) return;
      // The application proxy protects all page routes except login.
      if (location.pathname === "/login" || Array.from(document.querySelectorAll(modal)).some(el => el.getClientRects().length)) return;
      if (!path) {
        event.preventDefault();
        actions?.escape?.();
        return;
      }
      if (document.activeElement?.closest(editor) ||
          (event.target instanceof Element && event.target.closest(editor))) return;
      event.preventDefault();
      if (location.pathname === path) {
        const url = new URL(location.href);
        if (url.searchParams.get("focus") !== "1") {
          url.searchParams.set("focus", "1");
          window.history.replaceState(null, "", url);
        }
        actions?.focus?.();
        return;
      }
      if (actions?.canLeave && !actions.canLeave()) return;
      const query = new URLSearchParams({ focus: "1" });
      if (actions?.admin) query.set("admin", actions.admin);
      router.push(path + "?" + query);
    }
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [router]);
  return <PageContext.Provider value={pageRef}>{children}</PageContext.Provider>;
}
