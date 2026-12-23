"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, LoaderCircle, Shield, Trash2, UserPlus, X } from "lucide-react";
import Sidebar from "@/components/Sidebar";
import { useToast } from "@/components/ToastProvider";

type SessionInfo = { name: string; role: "superadmin" | "admin" };
type AppUserRow = { id: string; name: string; role: "superadmin" | "admin"; createdAt: string };

function displayDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function PasswordEditor({ user }: { user: AppUserRow }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = fields.get("password");
    if (password !== fields.get("confirm")) return setError("Passwords do not match.");
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || "Could not update password.");
      dialog.current?.close();
      toast("success", `Password updated for ${user.name}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update password.");
    } finally {
      setSaving(false);
    }
  }

  return <>
    <button type="button" className="mr-2 rounded-lg border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50" onClick={() => dialog.current?.showModal()}>Change password</button>
    <dialog ref={dialog} aria-label={`Change password for ${user.name}`} className="m-auto w-[min(24rem,92vw)] rounded-xl p-5 text-left shadow-xl backdrop:bg-slate-900/40"
      onCancel={event => { if (saving) event.preventDefault(); }}
      onClose={event => { event.currentTarget.querySelector("form")?.reset(); setError(""); }}>
      <form onSubmit={submit}>
        <h2 className="font-bold text-slate-900">Change password for {user.name}</h2>
        <p className="mt-1 text-sm text-slate-500">Use 8–128 characters.</p>
        <fieldset disabled={saving}>
          {["password", "confirm"].map(field => <label key={field} className="mt-4 block text-sm font-semibold text-slate-700">
            {field === "password" ? "New password" : "Confirm new password"}
            <input name={field} required type="password" minLength={8} maxLength={128} autoComplete="new-password" className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2" />
          </label>)}
          {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
          <div className="mt-5 flex justify-end gap-3 text-sm font-semibold">
            <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
            <button className="rounded-lg bg-blue-700 px-4 py-2 text-white">{saving ? "Updating…" : "Update password"}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  </>;
}

export default function AdminsPage() {
  const toast = useToast();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [users, setUsers] = useState<AppUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setError("");
    const response = await fetch("/api/users", { cache: "no-store" });
    const result = await response.json() as { success: boolean; data?: AppUserRow[]; message?: string };
    if (response.status === 403) {
      setUsers([]);
      return;
    }
    if (!response.ok || !result.success || !Array.isArray(result.data)) throw new Error(result.message || "Could not load admins.");
    setUsers(result.data);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        const result = await response.json() as { success: boolean; data?: SessionInfo };
        if (!active) return;
        if (!response.ok || !result.success || !result.data) throw new Error("Could not read your session.");
        setSession(result.data);
        if (result.data.role === "superadmin") await loadUsers();
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load admins.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadUsers]);

  async function createAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      toast("error", "Passwords do not match.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, password }),
      });
      const result = await response.json() as { success: boolean; message?: string };
      if (!response.ok || !result.success) throw new Error(result.message || "Could not create this admin.");
      setName("");
      setPassword("");
      setConfirmPassword("");
      await loadUsers();
      toast("success", "Admin created successfully.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create this admin.");
      toast("error", reason instanceof Error ? reason.message : "Could not create this admin.");
    } finally {
      setSaving(false);
    }
  }

  async function removeAdmin(user: AppUserRow) {
    if (!window.confirm(`Remove admin ${user.name}? They will no longer be able to sign in.`)) return;
    setRemovingId(user.id);
    setError("");
    try {
      const response = await fetch(`/api/users/${user.id}`, { method: "DELETE" });
      const result = await response.json() as { success: boolean; message?: string };
      if (!response.ok || !result.success) throw new Error(result.message || "Could not remove this admin.");
      await loadUsers();
      toast("success", `${user.name} was removed.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove this admin.");
      toast("error", reason instanceof Error ? reason.message : "Could not remove this admin.");
    } finally {
      setRemovingId(null);
    }
  }

  const isSuperAdmin = session?.role === "superadmin";

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />
      <main className="min-h-screen md:ml-[250px]">
        <header className="sticky top-0 z-20 flex h-[76px] items-center border-b border-gray-200 bg-white pl-16 pr-5 md:px-8">
          <div>
            <p className="text-xs font-medium text-gray-400">WORKSPACE / ADMINS</p>
            <h1 className="mt-1 text-lg font-bold text-gray-900">Admins</h1>
          </div>
        </header>
        <div className="mx-auto max-w-[1100px] p-4 sm:p-6 lg:p-8">
          {error && <div role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><AlertCircle size={16} />{error}<button className="ml-auto" onClick={() => setError("")} aria-label="Dismiss error"><X size={16} /></button></div>}
          {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><LoaderCircle size={18} className="animate-spin" />Loading admins...</div> : !isSuperAdmin ? (
            <section className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
              <Shield className="mx-auto text-slate-400" size={28} />
              <h2 className="mt-3 text-lg font-bold text-slate-900">Operations only</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">Your admin account can create invoices, run daily hisab, and download reports. Only the super admin can create or remove admins.</p>
            </section>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
              <form onSubmit={(event) => void createAdmin(event)} className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-center gap-2"><UserPlus size={18} className="text-blue-700" /><h2 className="font-bold text-slate-900">Create admin</h2></div>
                <p className="mt-2 text-sm text-slate-500">This person can sign in and perform operations. They cannot create other admins.</p>
                <label className="mt-5 block text-sm font-semibold text-slate-700">Name
                  <input required value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400" />
                </label>
                <label className="mt-4 block text-sm font-semibold text-slate-700">Password
                  <input required type="password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400" />
                </label>
                <label className="mt-4 block text-sm font-semibold text-slate-700">Confirm password
                  <input required type="password" minLength={8} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400" />
                </label>
                <button type="submit" disabled={saving} className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{saving && <LoaderCircle size={16} className="animate-spin" />}Create admin</button>
              </form>
              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-100 p-5"><h2 className="font-bold text-slate-900">Accounts</h2><p className="mt-1 text-sm text-slate-500">Super admin manages this list. Admins only run the business operations.</p></div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-sm">
                    <thead className="bg-slate-50 text-[10px] font-bold tracking-wide text-slate-500"><tr><th className="px-5 py-3">NAME</th><th className="px-5 py-3">ROLE</th><th className="px-5 py-3">CREATED</th><th className="px-5 py-3 text-right">ACTIONS</th></tr></thead>
                    <tbody>
                      {users.map((user) => (
                        <tr key={user.id} className="border-t border-slate-100">
                          <td className="px-5 py-4 font-semibold text-slate-900">{user.name}</td>
                          <td className="px-5 py-4 text-slate-700">{user.role === "superadmin" ? "Super admin" : "Admin"}</td>
                          <td className="px-5 py-4 text-slate-700">{displayDate(user.createdAt)}</td>
                          <td className="px-5 py-4 text-right">
                            {user.role === "admin" && <PasswordEditor user={user} />}
                            {user.role === "admin" ? <button type="button" onClick={() => void removeAdmin(user)} disabled={removingId === user.id} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">{removingId === user.id ? <LoaderCircle size={14} className="animate-spin" /> : <Trash2 size={14} />}Remove</button> : <span className="text-xs text-slate-400">Protected</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
