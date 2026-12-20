
"use client";
import { Shortcut } from "./WorkspaceKeys";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  Scale, BookOpen, Users, FileText, LayoutDashboard,
  Wallet,
  Menu,
  X,
  LogOut,
  Shield,
} from "lucide-react";

type SessionInfo = { name: string; role: "superadmin" | "admin" };

const menuItems: Array<{ name: string; icon: typeof FileText; href: string; roles: Array<SessionInfo["role"]> }> = [
  { name: "Dashboard", icon: LayoutDashboard, href: "/", roles: ["superadmin", "admin"] },
  { name: "Invoices", icon: FileText, href: "/invoices", roles: ["superadmin", "admin"] },
  { name: "Party Master", icon: Users, href: "/party-master", roles: ["superadmin", "admin"] },
  { name: "Settling Entry", icon: BookOpen, href: "/settling-entry", roles: ["superadmin", "admin"] },
  { name: "Balance Sheet", icon: Scale, href: "/balance-sheet", roles: ["superadmin", "admin"] },
  { name: "Admins", icon: Shield, href: "/admins", roles: ["superadmin"] },
];

export default function Sidebar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);

  useEffect(() => {
    let active = true;
    void fetch("/api/auth/session", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { success: boolean; data?: SessionInfo };
        if (active && response.ok && result.success && result.data) setSession(result.data);
      })
      .catch(() => {
        /* Navigation still works if the session label cannot be loaded. */
      });
    return () => {
      active = false;
    };
  }, []);

  const visibleItems = menuItems.filter((item) => !session || item.roles.includes(session.role));

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.replace("/login");
  }

  return (
    <>
      <button aria-label="Open navigation" onClick={() => setMobileOpen(true)} className="fixed left-4 top-5 z-20 rounded-lg border border-gray-200 bg-white p-2 text-gray-700 shadow-sm md:hidden">
        <Menu size={20} />
      </button>
      {mobileOpen && <button aria-label="Close navigation overlay" onClick={() => setMobileOpen(false)} className="fixed inset-0 z-30 bg-slate-950/40 md:hidden" />}
      <aside className={`desktop-sidebar fixed left-0 top-0 z-40 flex h-screen w-[250px] flex-col bg-[#111827] text-white transition-transform duration-200 md:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}>
      <div className="flex h-[76px] items-center gap-3 border-b border-white/10 px-6">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600">
          <Wallet size={22} />
        </div>
        <button aria-label="Close navigation" onClick={() => setMobileOpen(false)} className="ml-auto rounded-md p-1 text-gray-400 hover:bg-white/10 hover:text-white md:hidden"><X size={19} /></button>
        <div>
          <h1 className="text-base font-bold">ID Hisab</h1>
          <p className="text-[11px] text-gray-400">MANAGEMENT SYSTEM</p>
        </div>
      </div>

      <nav className="sidebar-scroll flex-1 space-y-1 overflow-y-auto px-3">
        {visibleItems.map((item) => {
          const Icon = item.icon;

          return (
            <a
              key={item.name}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm transition ${
                (item.href === "/" ? pathname === "/" : pathname.startsWith(item.href))
                  ? "bg-blue-600 text-white shadow-lg shadow-blue-900/30"
                  : "text-gray-400 hover:bg-white/5 hover:text-white"
              }`}
            >
              <Icon size={19} />
              <span>{item.name}</span><Shortcut href={item.href} />
            </a>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-3">
        {session && <div className="px-4 py-2">
          <p className="truncate text-sm font-semibold text-white">{session.name}</p>
          <p className="text-[11px] uppercase tracking-wide text-gray-400">{session.role === "superadmin" ? "Super admin" : "Admin"}</p>
        </div>}
        <button onClick={() => void signOut()} className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm text-gray-400 hover:bg-white/5 hover:text-white">
          <LogOut size={19} />
          Sign out
        </button>
      </div>
      </aside>
    </>
  );
}
