"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { CheckCircle2, CircleAlert, X } from "lucide-react";

type Toast = { id: number; type: "success" | "error"; message: string };
type ToastContextValue = { toast: (type: Toast["type"], message: string) => void };
const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider.");
  return context.toast;
}

export default function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const toast = useCallback((type: Toast["type"], message: string) => {
    const id = Date.now() + Math.random();
    setItems((current) => [...current.slice(-3), { id, type, message }]);
    window.setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), 4500);
  }, []);

  return <ToastContext.Provider value={{ toast }}>
    {children}
    <div className="pointer-events-none fixed right-4 top-4 z-[100] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite" aria-relevant="additions">
      {items.map((item) => <div key={item.id} role={item.type === "error" ? "alert" : "status"} className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${item.type === "success" ? "border-green-200 bg-white text-green-800" : "border-red-200 bg-white text-red-800"}`}>
        {item.type === "success" ? <CheckCircle2 size={18} className="mt-0.5 shrink-0" /> : <CircleAlert size={18} className="mt-0.5 shrink-0" />}
        <span className="flex-1">{item.message}</span>
        <button type="button" aria-label="Dismiss notification" onClick={() => setItems((current) => current.filter((toastItem) => toastItem.id !== item.id))}><X size={16} /></button>
      </div>)}
    </div>
  </ToastContext.Provider>;
}
