"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Users,
  TrendingUp,
  TrendingDown,
  FileCheck,
  Upload,
  Plus,
  ArrowRight,
  FileSpreadsheet,
  FileText,
  Calculator,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import Header from "@/components/Header";
import StatCard from "@/components/StatCard";
import RecentReports, { type DashboardRecentReport } from "@/components/RecentReports";

type DashboardData = {
  totalActiveIDs: number;
  totalIDs: number;
  finalizedCount: number;
  totalReports: number;
  positiveAmount: string;
  negativeAmount: string;
  summaryScope: "today" | "latest" | "empty";
  recentReports: DashboardRecentReport[];
};

export default function Dashboard() {
  const [summary, setSummary] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void fetch("/api/dashboard", { cache: "no-store" })
      .then(async (res) => {
        const result = (await res.json()) as { success: boolean; data?: DashboardData };
        if (active && res.ok && result.success && result.data) {
          setSummary(result.data);
        }
      })
      .catch(() => {
        /* Fallback gracefully to empty indicators if offline */
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const scopeLabel =
    summary?.summaryScope === "today"
      ? "Today's reports"
      : summary?.summaryScope === "latest"
        ? "Latest saved report"
        : "No report data yet";

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />

      <main className="min-h-screen md:ml-[250px]">
        <Header />

        <div className="p-5 md:p-8">
          <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Welcome Back, Administrator</h1>
              <p className="mt-2 text-sm text-gray-500">
                Manage your daily ID records, OCR extraction, and fixed 7% settlements.
              </p>
            </div>

            <Link
              href="/upload"
              className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 hover:bg-blue-700"
            >
              <Plus size={18} />
              New Hisab
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              title="Total IDs"
              value={loading ? "—" : String(summary?.totalIDs ?? 0)}
              description={loading ? "Loading..." : `${summary?.totalActiveIDs ?? 0} active in ID Master`}
              icon={Users}
              iconColor="text-blue-600"
              iconBg="bg-blue-50"
            />

            <StatCard
              title="Positive Amount"
              value={loading ? "—" : `₹${summary?.positiveAmount ?? "0.00"}`}
              description={`${scopeLabel} · CL AMT (+)`}
              icon={TrendingUp}
              iconColor="text-green-600"
              iconBg="bg-green-50"
            />

            <StatCard
              title="Negative Amount"
              value={loading ? "—" : `₹${summary?.negativeAmount ?? "0.00"}`}
              description={`${scopeLabel} · CL AMT (-)`}
              icon={TrendingDown}
              iconColor="text-red-600"
              iconBg="bg-red-50"
            />

            <StatCard
              title="Saved Reports"
              value={loading ? "—" : String(summary?.finalizedCount ?? 0)}
              description={loading ? "Loading..." : `${summary?.totalReports ?? 0} total (incl. drafts)`}
              icon={FileCheck}
              iconColor="text-purple-600"
              iconBg="bg-purple-50"
            />
          </div>

          <div className="mt-8">
            <h2 className="mb-4 text-lg font-bold text-gray-900">Quick Actions</h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[
                {
                  title: "Upload Screenshot",
                  description: "Table-aware OCR & verification",
                  icon: Upload,
                  href: "/upload",
                  color: "bg-blue-50 text-blue-600",
                },
                {
                  title: "New Daily Hisab",
                  description: "Create or edit a report",
                  icon: Calculator,
                  href: "/daily-hisab",
                  color: "bg-purple-50 text-purple-600",
                },
                {
                  title: "Excel Reports",
                  description: "Download .xlsx spreadsheets",
                  icon: FileSpreadsheet,
                  href: "/reports",
                  color: "bg-green-50 text-green-600",
                },
                {
                  title: "PDF Reports",
                  description: "Export landscape PDFs",
                  icon: FileText,
                  href: "/reports",
                  color: "bg-orange-50 text-orange-600",
                },
              ].map((item) => {
                const Icon = item.icon;

                return (
                  <Link
                    key={item.title}
                    href={item.href}
                    className="dashboard-card group flex items-center gap-4 p-5 hover:-translate-y-1 hover:shadow-md"
                  >
                    <div className={`rounded-xl p-3 ${item.color}`}>
                      <Icon size={23} />
                    </div>

                    <div className="flex-1">
                      <h3 className="text-sm font-bold text-gray-800">{item.title}</h3>
                      <p className="mt-1 text-xs text-gray-500">{item.description}</p>
                    </div>

                    <ArrowRight
                      size={17}
                      className="text-gray-400 transition group-hover:translate-x-1 group-hover:text-blue-600"
                    />
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="mt-8">
            <RecentReports reports={summary?.recentReports ?? []} loading={loading} />
          </div>

          <footer className="mt-8 border-t border-gray-200 py-5 text-center text-xs text-gray-400">
            ID Hisab Manager © 2026. All rights reserved.
          </footer>
        </div>
      </main>
    </div>
  );
}
