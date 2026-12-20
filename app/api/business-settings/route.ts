import { timed, json } from "@/lib/api-timing";
import { NextRequest } from "next/server";
import connectDB from "@/lib/mongodb";
import { requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";
import BusinessSettings from "@/models/BusinessSettings";

async function handleGET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  try {
    await connectDB();
    const settings = await BusinessSettings.findOneAndUpdate({ key: "default" }, { $setOnInsert: { key: "default" } }, { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }).lean();
    return json({ success: true, data: settings });
  } catch {
    return json({ success: false, message: "Could not load business settings." }, { status: 503 });
  }
}

async function handlePUT(request: NextRequest) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  const body = await readJsonBody(request, 1_600_000);
  if (!body.success) return json({ success: false, message: body.message }, { status: body.status });
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) return json({ success: false, message: "Invalid business settings." }, { status: 400 });
  const values = body.data as Record<string, unknown>;
  const fields = ["businessName", "address", "contactDetails", "defaultReportTitle"] as const;
  const limits = { businessName: 150, address: 500, contactDetails: 200, defaultReportTitle: 150 };
  const normalized: Record<string, string> = {};
  for (const field of fields) {
    const value = typeof values[field] === "string" ? values[field].trim() : "";
    if (value.length > limits[field] || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) return json({ success: false, message: `${field} is invalid.` }, { status: 400 });
    normalized[field] = value;
  }
  const logoDataUrl = typeof values.logoDataUrl === "string" ? values.logoDataUrl : "";
  if (logoDataUrl && (!/^data:image\/(?:png|jpeg);base64,[a-z\d+/]+=*$/i.test(logoDataUrl) || logoDataUrl.length > 1_500_000)) {
    return json({ success: false, message: "Logo must be a PNG or JPEG image under 1 MB." }, { status: 400 });
  }
  try {
    await connectDB();
    const settings = await BusinessSettings.findOneAndUpdate({ key: "default" }, { $set: { ...normalized, logoDataUrl } }, { returnDocument: "after", upsert: true, runValidators: true }).lean();
    return json({ success: true, data: settings });
  } catch {
    return json({ success: false, message: "Could not save business settings." }, { status: 503 });
  }
}

export const GET = timed(handleGET);
export const PUT = timed(handlePUT);
