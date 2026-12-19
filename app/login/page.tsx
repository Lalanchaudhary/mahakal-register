"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, LockKeyhole, UserRound, Wallet } from "lucide-react";
import { useToast } from "@/components/ToastProvider";

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, password }),
      });
      const result = await response.json() as { success: boolean; message?: string };
      if (!response.ok || !result.success) throw new Error(result.message || "Could not sign in.");
      const next = new URLSearchParams(window.location.search).get("next");
      toast("success", "Signed in successfully.");
      router.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/invoices");
      router.refresh();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Could not sign in.";
      setError(message);
      toast("error", message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
    <section className="w-full max-w-md rounded-3xl border border-white/10 bg-white p-7 shadow-2xl sm:p-9">
      <div className="mb-7 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white"><Wallet size={24} /></div>
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600">ID Hisab Manager</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-900">Sign in</h1>
      <p className="mt-2 text-sm leading-6 text-slate-500">Super admin and admins sign in with a name and password. Admins can run daily operations. Only the super admin can create other admins. Sessions expire after 8 hours.</p>
      <form onSubmit={(event) => void signIn(event)} className="mt-7 space-y-4">
        <label className="block text-sm font-semibold text-slate-700">Name
          <span className="relative mt-2 block"><UserRound size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input autoComplete="username" required value={name} onChange={(event) => setName(event.target.value)} className="w-full rounded-xl border border-slate-200 py-3 pl-10 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100" /></span>
        </label>
        <label className="block text-sm font-semibold text-slate-700">Password
          <span className="relative mt-2 block"><LockKeyhole size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input autoComplete="current-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-xl border border-slate-200 py-3 pl-10 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100" /></span>
        </label>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy || !name.trim() || !password} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-60">{busy && <LoaderCircle size={17} className="animate-spin" />}Sign in</button>
      </form>
    </section>
  </main>;
}
