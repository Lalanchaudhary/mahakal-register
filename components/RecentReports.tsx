"use client";

import Link from "next/link";
import { Eye, FileClock } from "lucide-react";

export type DashboardRecentReport = {
  _id: string;
  reportDate: string;
  title: string;
  numberOfIDs: number;
  status: "draft" | "finalized";
  verificationStatus: "unverified" | "verified";
  settlementTotal: string;
};

export default function RecentReports({
  reports,
  loading,
}: {
  reports: DashboardRecentReport[];
  loading: boolean;
}) {
  return (
    <div className="dashboard-card overflow-hidden">
      <div className="flex items-center justify-between border-b border-gray-100 p-5">
        <div>
          <h3 className="font-bold text-gray-900">Recent Reports</h3>
          <p className="mt-1 text-xs text-gray-500">Your latest saved Daily Hisab records</p>
        </div>

        <Link href="/history" className="text-xs font-semibold text-blue-600 hover:text-blue-800">
          View All
        </Link>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-gray-500">Loading recent reports...</div>
      ) : reports.length === 0 ? (
        <div className="px-5 py-12 text-center">
          <FileClock size={26} className="mx-auto text-gray-300" />
          <p className="mt-3 text-sm font-semibold text-gray-700">No saved reports yet</p>
          <p className="mt-1 text-xs text-gray-500">Upload a screenshot or open Daily Hisab to create your first report.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-left text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500">
              <tr>
                <th className="px-5 py-4">DATE</th>
                <th className="px-5 py-4">REPORT</th>
                <th className="px-5 py-4">TOTAL IDS</th>
                <th className="px-5 py-4">NET SETTLEMENT</th>
                <th className="px-5 py-4">STATUS</th>
                <th className="px-5 py-4">ACTION</th>
              </tr>
            </thead>

            <tbody>
              {reports.map((report) => (
                <tr key={report._id} className="border-t border-gray-100 hover:bg-gray-50">
                  <td className="px-5 py-4 text-gray-600">{report.reportDate}</td>
                  <td className="px-5 py-4 font-medium text-gray-800">{report.title}</td>
                  <td className="px-5 py-4 text-gray-600">{report.numberOfIDs}</td>
                  <td
                    className={`px-5 py-4 font-mono font-semibold tabular-nums ${
                      report.settlementTotal.startsWith("-") ? "text-red-700" : "text-gray-800"
                    }`}
                  >
                    ₹{report.settlementTotal}
                  </td>
                  <td className="px-5 py-4">
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        report.verificationStatus === "verified"
                          ? "bg-blue-50 text-blue-700"
                          : report.status === "finalized"
                            ? "bg-green-50 text-green-700"
                            : "bg-yellow-50 text-yellow-700"
                      }`}
                    >
                      {report.verificationStatus === "verified"
                        ? "Verified"
                        : report.status === "finalized"
                          ? "Finalized"
                          : "Draft"}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <Link
                      href={`/daily-hisab?report=${report._id}`}
                      title="Open report"
                      className="inline-flex rounded-lg p-2 text-gray-500 hover:bg-blue-50 hover:text-blue-600"
                    >
                      <Eye size={17} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
