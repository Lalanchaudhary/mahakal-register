import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import IDMaster from "@/models/IDMaster";
import { requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";

type RouteContext = { params: Promise<{ id: string }> };

function isDuplicateKey(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

export async function PUT(request: NextRequest, { params }: RouteContext) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) {
    return NextResponse.json({ success: false, message: "Invalid ID record" }, { status: 400 });
  }

  try {
    const body = await readJsonBody(request, 16_384);
    if (!body.success) return NextResponse.json({ success: false, message: body.message }, { status: body.status });
    if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
      return NextResponse.json({ success: false, message: "Invalid request body" }, { status: 400 });
    }
    const values = body.data as Record<string, unknown>;
    const idName = typeof values.idName === "string" ? values.idName.trim().toUpperCase() : "";
    const percentage = values.percentage;
    if (!idName || idName.length > 100 || /[\u0000-\u001f]/.test(idName) || typeof percentage !== "number" || !Number.isFinite(percentage) || percentage < 0 || percentage > 100 || typeof values.isActive !== "boolean") {
      return NextResponse.json({ success: false, message: "Enter a username and a percentage from 0 to 100" }, { status: 400 });
    }

    await connectDB();
    const updated = await IDMaster.findByIdAndUpdate(
      id,
      { $set: { idName, percentage, isActive: values.isActive, commission: 7 } },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return NextResponse.json({ success: false, message: "ID not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    if (isDuplicateKey(error)) {
      return NextResponse.json({ success: false, message: "This username already exists" }, { status: 409 });
    }
    console.error("PUT ID error:", error);
    return NextResponse.json({ success: false, message: "Failed to update ID" }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  const authError = requireAppAuth(_request, true);
  if (authError) return authError;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) {
    return NextResponse.json({ success: false, message: "Invalid ID record" }, { status: 400 });
  }

  try {
    await connectDB();
    const deleted = await IDMaster.findByIdAndDelete(id).lean();
    if (!deleted) {
      return NextResponse.json({ success: false, message: "ID not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: "ID deleted" });
  } catch (error) {
    console.error("DELETE ID error:", error);
    return NextResponse.json({ success: false, message: "Failed to delete ID" }, { status: 500 });
  }
}
