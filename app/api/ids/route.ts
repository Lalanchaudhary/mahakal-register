import { timed, json } from "@/lib/api-timing";

import { NextRequest } from "next/server";
import connectDB, { classifyMongoError } from "@/lib/mongodb";
import IDMaster from "@/models/IDMaster";
import { requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";


async function handleGET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  try {
    await connectDB();

    const search = request.nextUrl.searchParams.get("search")?.trim().slice(0, 120);
    const filter = search
      ? { idName: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }
      : {};

    const ids = await IDMaster.find()
      .where(filter)
      .sort({ createdAt: -1 })
      .lean();

    return json({
      success: true,
      data: ids,
    });
  } catch (error) {
    console.error("GET IDs error:", error);

    const message = classifyMongoError(error);

    return json(
      { success: false, message },
      { status: 503 }
    );
  }
}

async function handlePOST(request: NextRequest) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  try {
    await connectDB();

    const body = await readJsonBody(request, 16_384);
    if (!body.success) return json({ success: false, message: body.message }, { status: body.status });
    if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
      return json({ success: false, message: "Invalid request body" }, { status: 400 });
    }
    const values = body.data as Record<string, unknown>;

    const idName = typeof values.idName === "string"
      ? values.idName.trim().toUpperCase()
      : "";
    const percentage = values.percentage;

    if (!idName || idName.length > 100 || /[\u0000-\u001f]/.test(idName) || typeof percentage !== "number" || !Number.isFinite(percentage) ||
        percentage < 0 || percentage > 100) {
      return json(
        { success: false, message: "Invalid ID name or percentage" },
        { status: 400 }
      );
    }

    const newID = await IDMaster.create({
      idName,
      percentage,
      commission: 7,
      ...(typeof values.isActive === "boolean" ? { isActive: values.isActive } : {}),
    });

    return json(
      { success: true, data: newID },
      { status: 201 }
    );
  } catch (error: unknown) {
    const duplicate =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000;

    return json(
      {
        success: false,
        message: duplicate
          ? "This ID already exists"
          : "Failed to create ID",
      },
      { status: duplicate ? 409 : 500 }
    );
  }
}

export const GET = timed(handleGET);
export const POST = timed(handlePOST);
