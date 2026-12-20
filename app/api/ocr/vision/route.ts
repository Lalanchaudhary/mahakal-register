import { timed, json } from "@/lib/api-timing";
import { NextRequest } from "next/server";
import { requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";
import { resolveVisionConfig, runAiVisionExtraction } from "@/lib/ai-vision";

async function handleGET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  const config = resolveVisionConfig();
  return json({
    success: true,
    data: {
      configured: config.configured,
      provider: config.provider,
      model: config.model,
    },
  });
}

async function handlePOST(request: NextRequest) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;

  const config = resolveVisionConfig();
  if (!config.configured) {
    return json(
      {
        success: false,
        message: "AI Vision fallback is disabled. Configure OCR_VISION_PROVIDER and OCR_VISION_API_KEY in the server environment to enable it.",
      },
      { status: 503 },
    );
  }

  const body = await readJsonBody(request, 2_000_000);
  if (!body.success) {
    return json({ success: false, message: body.message }, { status: body.status });
  }
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return json({ success: false, message: "Invalid AI Vision request body." }, { status: 400 });
  }

  const values = body.data as Record<string, unknown>;
  try {
    const extraction = await runAiVisionExtraction({
      rowImage: typeof values.rowImage === "string" ? values.rowImage : undefined,
      usernameCrop: typeof values.usernameCrop === "string" ? values.usernameCrop : undefined,
      amountCrop: typeof values.amountCrop === "string" ? values.amountCrop : undefined,
    });
    return json({
      success: true,
      data: {
        ...extraction.result,
        provider: extraction.provider,
        model: extraction.model,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI Vision extraction failed.";
    return json({ success: false, message }, { status: 502 });
  }
}

export const GET = timed(handleGET);
export const POST = timed(handlePOST);
