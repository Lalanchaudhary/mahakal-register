import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import { requireAppAuth } from "@/lib/app-auth";
import { sumMoney } from "@/lib/financial-calculations";
import DailyHisabReport from "@/models/DailyHisabReport";
import IDMaster from "@/models/IDMaster";

export async function GET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;

  try {
    await connectDB();

    const [totalActiveIDs, totalIDs, finalizedCount, totalReports, recentDocs] = await Promise.all([
      IDMaster.countDocuments({ isActive: true }),
      IDMaster.countDocuments(),
      DailyHisabReport.countDocuments({ status: "finalized" }),
      DailyHisabReport.countDocuments(),
      DailyHisabReport.find()
        .select("title reportDate status verificationStatus numberOfIDs rows updatedAt")
        .sort({ reportDate: -1, updatedAt: -1 })
        .limit(8)
        .lean(),
    ]);

    const today = new Date().toISOString().slice(0, 10);
    const todayReports = recentDocs.filter((r) => r.reportDate === today);
    const summarySource = todayReports.length > 0 ? todayReports : recentDocs.slice(0, 1);

    const positiveValues: string[] = [];
    const negativeValues: string[] = [];
    for (const report of summarySource) {
      for (const row of report.rows ?? []) {
        if (row.clientPLPositive) positiveValues.push(row.clientPLPositive);
        if (row.clientPLNegative) negativeValues.push(row.clientPLNegative);
      }
    }

    const recentReports = recentDocs.slice(0, 5).map((report) => {
      const settlement = sumMoney(
        (report.rows ?? []).map((row) => row.settlementAmount ?? "0"),
      );
      return {
        _id: String(report._id),
        reportDate: report.reportDate,
        title: report.title,
        numberOfIDs: report.numberOfIDs,
        status: report.status,
        verificationStatus: report.verificationStatus,
        settlementTotal: settlement,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        totalActiveIDs,
        totalIDs,
        finalizedCount,
        totalReports,
        positiveAmount: sumMoney(positiveValues),
        negativeAmount: sumMoney(negativeValues),
        summaryScope: todayReports.length > 0 ? "today" : recentDocs.length > 0 ? "latest" : "empty",
        recentReports,
      },
    });
  } catch (error) {
    console.error("GET dashboard error:", error);
    return NextResponse.json({ success: false, message: "Failed to load dashboard summary." }, { status: 500 });
  }
}
