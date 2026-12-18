
"use client";

import { useEffect, useState } from "react";
import {
  Bell,
  CalendarDays,
} from "lucide-react";

export default function Header() {
  const [today, setToday] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setToday(new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(new Date()));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-gray-200 bg-white pl-16 pr-5 md:px-8">
      <div className="flex items-center gap-3">
        <div>
          <h2 className="text-lg font-bold text-gray-900">
            Dashboard
          </h2>
          <p className="hidden text-xs text-gray-500 sm:block">
            Welcome to your ID Hisab Manager
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="hidden items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-xs text-gray-500 sm:flex">
          <CalendarDays size={15} />
          {today || "Loading date…"}
        </div>

        <button className="relative rounded-xl border border-gray-200 p-2.5 text-gray-600 hover:bg-gray-50">
          <Bell size={19} />
          <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-red-500" />
        </button>

        <div className="hidden items-center gap-2 border-l border-gray-200 pl-3 sm:flex">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-700">
            Y
          </div>
        </div>
      </div>
    </header>
  );
}
