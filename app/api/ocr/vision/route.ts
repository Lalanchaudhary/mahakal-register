import { NextRequest, NextResponse } from "next/server";
import { requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";
import { resolveVisionConfig, runAiVisionExtraction } from "@/lib/ai-vision";

export async function GET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  const config = resolveVisionConfig();
  return NextResponse.json({
    success: true,
    data: {
      configured: config.configured,
      provider: config.provider,
      model: config.model,
    },
  });
}

export async function POST(request: NextRequest) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;

  const config = resolveVisionConfig();
  if (!config.configured) {
    return NextResponse.json(
      {
        success: false,
        message: "AI Vision fallback is disabled. Configure OCR_VISION_PROVIDER and OCR_VISION_API_KEY in the server environment to enable it.",
      },
      { status: 503 },
    );
  }

  const body = await readJsonBody(request, 2_000_000);
  if (!body.success) {
    return NextResponse.json({ success: false, message: body.message }, { status: body.status });
  }
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return NextResponse.json({ success: false, message: "Invalid AI Vision request body." }, { status: 400 });
  }

  const values = body.data as Record<string, unknown>;
  try {
    const extraction = await runAiVisionExtraction({
      rowImage: typeof values.rowImage === "string" ? values.rowImage : undefined,
      usernameCrop: typeof values.usernameCrop === "string" ? values.usernameCrop : undefined,
      amountCrop: typeof values.amountCrop === "string" ? values.amountCrop : undefined,
    });
    return NextResponse.json({
      success: true,
      data: {
        ...extraction.result,
        provider: extraction.provider,
        model: extraction.model,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI Vision extraction failed.";
    return NextResponse.json({ success: false, message }, { status: 502 });
  }
}
