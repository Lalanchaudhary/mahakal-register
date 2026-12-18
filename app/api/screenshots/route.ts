import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import { requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";
import UploadedScreenshot from "@/models/UploadedScreenshot";

const DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

export async function POST(request: NextRequest) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;

  const body = await readJsonBody(request, 12_000_000);
  if (!body.success) {
    return NextResponse.json({ success: false, message: body.message }, { status: body.status });
  }
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return NextResponse.json({ success: false, message: "Invalid screenshot payload." }, { status: 400 });
  }

  const values = body.data as Record<string, unknown>;
  const items = Array.isArray(values.screenshots) ? values.screenshots : [values];
  if (!items.length || items.length > 10) {
    return NextResponse.json({ success: false, message: "Provide between 1 and 10 screenshots." }, { status: 400 });
  }

  try {
    await connectDB();
    const saved: Array<{ id: string; fileName: string; sha256: string; deduplicated: boolean }> = [];

    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return NextResponse.json({ success: false, message: "Invalid screenshot item." }, { status: 400 });
      }
      const record = item as Record<string, unknown>;
      const fileName = typeof record.fileName === "string" ? record.fileName.trim().slice(0, 200) : "";
      const dataUrl = typeof record.dataUrl === "string" ? record.dataUrl.trim() : "";
      const match = dataUrl.match(DATA_URL_RE);
      if (!fileName || !match) {
        return NextResponse.json({ success: false, message: `Screenshot "${fileName || "unknown"}" is invalid.` }, { status: 400 });
      }

      const mimeType = match[1] as "image/jpeg" | "image/png" | "image/webp";
      const base64 = match[2];
      const buffer = Buffer.from(base64, "base64");
      if (!buffer.byteLength || buffer.byteLength > 8_500_000) {
        return NextResponse.json({ success: false, message: `Screenshot "${fileName}" exceeds 8.5 MB storage limit.` }, { status: 413 });
      }

      const sha256 = createHash("sha256").update(buffer).digest("hex");
      const width = typeof record.width === "number" && Number.isFinite(record.width) ? Math.round(record.width) : null;
      const height = typeof record.height === "number" && Number.isFinite(record.height) ? Math.round(record.height) : null;

      const existing = await UploadedScreenshot.findOne({ sha256 }).select("_id fileName sha256").lean();
      if (existing) {
        saved.push({ id: String(existing._id), fileName: existing.fileName, sha256: existing.sha256, deduplicated: true });
        continue;
      }

      const created = await UploadedScreenshot.create({
        fileName,
        mimeType,
        sizeBytes: buffer.byteLength,
        sha256,
        width,
        height,
        dataBase64: base64,
      });
      saved.push({ id: String(created._id), fileName: created.fileName, sha256: created.sha256, deduplicated: false });
    }

    return NextResponse.json({ success: true, data: saved }, { status: 201 });
  } catch (error) {
    console.error("POST screenshots error:", error);
    return NextResponse.json({ success: false, message: "Failed to persist uploaded screenshots." }, { status: 500 });
  }
}
