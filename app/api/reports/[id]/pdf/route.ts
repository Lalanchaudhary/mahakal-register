import { timed, json } from "@/lib/api-timing";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import { invoiceScope, readAppSession, requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";
import DailyHisabReport from "@/models/DailyHisabReport";

type Context = { params: Promise<{ id: string }> };

async function handleGET(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return json({ success: false, message: "Report not found." }, { status: 404 });
  try {
    await connectDB();
    const report = await DailyHisabReport.findOne({ _id: id, ...invoiceScope(request) }).select("+pdfDataUrl pdfFileName").lean();
    if (!report?.pdfDataUrl) return json({ success: false, message: "No saved statement is available for this report." }, { status: 404 });
    const jpeg = report.pdfDataUrl.startsWith("data:image/jpeg;base64,");
    const bytes = Buffer.from(report.pdfDataUrl.slice(report.pdfDataUrl.indexOf(",") + 1), "base64");
    const filename = (report.pdfFileName || "settlement-statement.pdf").replace(/[\r\n"\\]/g, "_");
    return new NextResponse(bytes, { headers: { "Content-Type": jpeg ? "image/jpeg" : "application/pdf", "Content-Length": String(bytes.byteLength), "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store" } });
  } catch {
    return json({ success: false, message: "Could not download the saved statement." }, { status: 503 });
  }
}

async function handlePOST(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return json({ success: false, message: "Report not found." }, { status: 404 });
  const body = await readJsonBody(request, 9_000_000);
  if (!body.success) return json({ success: false, message: body.message }, { status: body.status });
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) return json({ success: false, message: "Invalid JPG request." }, { status: 400 });
  const values = body.data as Record<string, unknown>;
  const pdfDataUrl = typeof values.pdfDataUrl === "string" ? values.pdfDataUrl : "";
  const fileName = typeof values.fileName === "string" ? values.fileName.replace(/[^a-z0-9._-]/gi, "-").slice(0, 180) : "settlement-statement.jpg";
  if (!fileName.endsWith(".jpg") || pdfDataUrl.length > 8_500_000 || !/^data:image\/jpeg;base64,[a-z\d+/]+=*$/i.test(pdfDataUrl)) return json({ success: false, message: "JPG file is invalid or too large to save." }, { status: 400 });
  const pdfBytes = Buffer.from(pdfDataUrl.slice("data:image/jpeg;base64,".length), "base64");
  if (!pdfBytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return json({ success: false, message: "JPG file is invalid." }, { status: 400 });
  try {
    await connectDB();
    const report = await DailyHisabReport.findOneAndUpdate({
      _id: id, ...invoiceScope(request),
      $or: [{ partyAccountId: { $exists: false } }, { ownerAdminId: readAppSession(request)!.userId }],
      ...(typeof values.version === "number" ? { __v: values.version } : {}),
    }, { $set: { pdfDataUrl, pdfFileName: fileName, pdfSavedAt: new Date() } }, { returnDocument: "after", projection: "_id pdfFileName pdfSavedAt" }).lean();
    if (!report) return json({ success: false, message: "Report not found." }, { status: 404 });
    return json({ success: true, data: report });
  } catch {
    return json({ success: false, message: "Could not save the JPG with this report." }, { status: 503 });
  }
}

export const GET = timed(handleGET);
export const POST = timed(handlePOST);
