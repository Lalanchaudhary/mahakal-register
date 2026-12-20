import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import { invoiceScope, readAppSession, requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";
import DailyHisabReport from "@/models/DailyHisabReport";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });
  try {
    await connectDB();
    const report = await DailyHisabReport.findOne({ _id: id, ...invoiceScope(request) }).select("+pdfDataUrl pdfFileName").lean();
    if (!report?.pdfDataUrl) return NextResponse.json({ success: false, message: "No saved PDF is available for this report." }, { status: 404 });
    const bytes = Buffer.from(report.pdfDataUrl.slice("data:application/pdf;base64,".length), "base64");
    const filename = (report.pdfFileName || "settlement-statement.pdf").replace(/[\r\n"\\]/g, "_");
    return new NextResponse(bytes, { headers: { "Content-Type": "application/pdf", "Content-Length": String(bytes.byteLength), "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ success: false, message: "Could not download the saved PDF." }, { status: 503 });
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });
  const body = await readJsonBody(request, 9_000_000);
  if (!body.success) return NextResponse.json({ success: false, message: body.message }, { status: body.status });
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) return NextResponse.json({ success: false, message: "Invalid PDF request." }, { status: 400 });
  const values = body.data as Record<string, unknown>;
  const pdfDataUrl = typeof values.pdfDataUrl === "string" ? values.pdfDataUrl : "";
  const fileName = typeof values.fileName === "string" ? values.fileName.replace(/[^a-z0-9._-]/gi, "-").slice(0, 180) : "settlement-statement.pdf";
  if (pdfDataUrl.length > 8_500_000 || !/^data:application\/pdf;base64,[a-z\d+/]+=*$/i.test(pdfDataUrl)) return NextResponse.json({ success: false, message: "PDF file is invalid or too large to save." }, { status: 400 });
  const pdfBytes = Buffer.from(pdfDataUrl.slice("data:application/pdf;base64,".length), "base64");
  if (pdfBytes.subarray(0, 5).toString() !== "%PDF-") return NextResponse.json({ success: false, message: "PDF file is invalid." }, { status: 400 });
  try {
    await connectDB();
    const report = await DailyHisabReport.findOneAndUpdate({
      _id: id, ...invoiceScope(request),
      $or: [{ partyAccountId: { $exists: false } }, { ownerAdminId: readAppSession(request)!.userId }],
      ...(typeof values.version === "number" ? { __v: values.version } : {}),
    }, { $set: { pdfDataUrl, pdfFileName: fileName, pdfSavedAt: new Date() } }, { new: true, projection: "_id pdfFileName pdfSavedAt" }).lean();
    if (!report) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });
    return NextResponse.json({ success: true, data: report });
  } catch {
    return NextResponse.json({ success: false, message: "Could not save the PDF with this report." }, { status: 503 });
  }
}
