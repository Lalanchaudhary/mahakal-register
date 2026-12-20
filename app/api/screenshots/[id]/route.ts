import { timed, json } from "@/lib/api-timing";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import { requireAppAuth } from "@/lib/app-auth";
import UploadedScreenshot from "@/models/UploadedScreenshot";

type Context = { params: Promise<{ id: string }> };

async function handleGET(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request);
  if (authError) return authError;

  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) {
    return json({ success: false, message: "Invalid screenshot reference." }, { status: 400 });
  }

  try {
    await connectDB();
    const doc = await UploadedScreenshot.findById(id).select("fileName mimeType dataBase64").lean();
    if (!doc) {
      return json({ success: false, message: "Screenshot not found." }, { status: 404 });
    }
    const bytes = Buffer.from(doc.dataBase64, "base64");
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": doc.mimeType,
        "Content-Disposition": `inline; filename="${doc.fileName.replace(/[^a-z0-9._-]/gi, "_")}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    console.error("GET screenshot error:", error);
    return json({ success: false, message: "Failed to load screenshot." }, { status: 500 });
  }
}

export const GET = timed(handleGET);
