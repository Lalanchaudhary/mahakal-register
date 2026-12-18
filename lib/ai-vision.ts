import { cleanUsernameCell, parseClientPL, validateUsernameCell } from "./ocr-parser";

export type VisionProvider = "none" | "openai" | "gemini" | "openai-compatible";

export type AiVisionCellResult = {
  username: string | null;
  clientPL: string | null;
  confidence: number;
  needsReview: boolean;
};

export type VisionConfig = {
  configured: boolean;
  provider: VisionProvider;
  model: string | null;
  baseUrl: string | null;
};

const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;

const VISION_SYSTEM_PROMPT = [
  "You extract exactly two fields from a cropped row or cropped cells of a financial account table.",
  "Target columns: 'User Name' (first column) and 'Client(P/L)' (fourth column).",
  "IGNORE CR, Balance, Exposure, Available Balance, U st, B st, Exposure Limit, and Default(%).",
  "Rules:",
  "1. Never guess, invent, or infer missing characters or digits.",
  "2. Preserve exact negative signs ('-' or parentheses), decimals, and thousands separators in Client(P/L).",
  "3. If either username or Client(P/L) is blurry, cut off, or uncertain, return null for that field and set needsReview to true.",
  "4. Return ONLY valid JSON matching: {\"username\": string | null, \"clientPL\": string | null, \"confidence\": number, \"needsReview\": boolean}.",
].join("\n");

export function resolveVisionConfig(env: NodeJS.ProcessEnv = process.env): VisionConfig {
  const rawProvider = (env.OCR_VISION_PROVIDER ?? "none").trim().toLowerCase();
  const provider: VisionProvider =
    rawProvider === "openai" || rawProvider === "gemini" || rawProvider === "openai-compatible"
      ? rawProvider
      : "none";
  const apiKey = env.OCR_VISION_API_KEY?.trim() ?? "";
  const customModel = env.OCR_VISION_MODEL?.trim() ?? "";
  const customBaseUrl = env.OCR_VISION_BASE_URL?.trim() ?? "";

  if (provider === "none" || !apiKey) {
    return { configured: false, provider: "none", model: null, baseUrl: null };
  }

  if (provider === "openai-compatible" && !isAllowedBaseUrl(customBaseUrl)) {
    return { configured: false, provider: "none", model: null, baseUrl: null };
  }

  const defaultModel = provider === "gemini" ? "gemini-2.5-flash" : "gpt-4o-mini";
  const baseUrl =
    provider === "openai"
      ? (isAllowedBaseUrl(customBaseUrl) ? customBaseUrl : "https://api.openai.com/v1")
      : provider === "gemini"
        ? (isAllowedBaseUrl(customBaseUrl) ? customBaseUrl : "https://generativelanguage.googleapis.com/v1beta")
        : customBaseUrl;

  return {
    configured: true,
    provider,
    model: customModel || defaultModel,
    baseUrl: baseUrl.replace(/\/+$/, ""),
  };
}

function isAllowedBaseUrl(url: string) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") return true;
    return parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

export function validateCroppedDataUrl(value: unknown, maxBytes = 750_000): { mimeType: string; base64: string; dataUrl: string } | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(DATA_URL_RE);
  if (!match) return null;
  const mimeSubtype = match[1];
  const base64 = match[2];
  const approxBytes = Math.floor((base64.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > maxBytes) return null;
  return { mimeType: `image/${mimeSubtype}`, base64, dataUrl: value.trim() };
}

/** Parse and strictly validate structured JSON returned by an AI Vision model. */
export function parseAiVisionJson(rawText: string): AiVisionCellResult {
  const cleaned = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("AI Vision response was not a JSON object.");
  }

  let username: string | null = null;
  if (typeof parsed.username === "string" && parsed.username.trim()) {
    const candidate = cleanUsernameCell(parsed.username);
    if (validateUsernameCell(candidate).valid) username = candidate;
  }

  let clientPL: string | null = null;
  if (typeof parsed.clientPL === "string" && parsed.clientPL.trim()) {
    const compact = parsed.clientPL.trim().replace(/\s+/g, "");
    if (parseClientPL(compact) !== null) clientPL = compact;
  } else if (typeof parsed.clientPL === "number" && Number.isFinite(parsed.clientPL)) {
    clientPL = String(parsed.clientPL);
  }

  const rawConfidence = Number(parsed.confidence);
  const confidence = Number.isFinite(rawConfidence) ? Math.max(0, Math.min(100, Math.round(rawConfidence))) : 0;
  const needsReview =
    Boolean(parsed.needsReview) ||
    username === null ||
    clientPL === null ||
    confidence < 75;

  return { username, clientPL, confidence, needsReview };
}

export async function runAiVisionExtraction(input: {
  rowImage?: string;
  usernameCrop?: string;
  amountCrop?: string;
}): Promise<{ result: AiVisionCellResult; provider: VisionProvider; model: string }> {
  const config = resolveVisionConfig();
  const apiKey = process.env.OCR_VISION_API_KEY?.trim() ?? "";
  if (!config.configured || !config.model || !config.baseUrl || !apiKey) {
    throw new Error("AI Vision fallback is not configured on the server.");
  }

  const images = [
    { label: "Cropped table row", parsed: validateCroppedDataUrl(input.rowImage) },
    { label: "Cropped User Name cell", parsed: validateCroppedDataUrl(input.usernameCrop) },
    { label: "Cropped Client(P/L) cell", parsed: validateCroppedDataUrl(input.amountCrop) },
  ].filter((item): item is { label: string; parsed: NonNullable<ReturnType<typeof validateCroppedDataUrl>> } => item.parsed !== null);

  if (!images.length) {
    throw new Error("Provide a cropped row or cropped cell image for AI Vision inspection.");
  }

  const promptText = `Inspect ONLY the provided cropped source image(s): ${images.map((item) => item.label).join(", ")}. Extract User Name and Client(P/L) as strict JSON.`;

  if (config.provider === "gemini") {
    const endpoint = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: VISION_SYSTEM_PROMPT }] },
        contents: [{
          role: "user",
          parts: [
            { text: promptText },
            ...images.map((img) => ({ inlineData: { mimeType: img.parsed.mimeType, data: img.parsed.base64 } })),
          ],
        }],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              username: { type: "STRING", nullable: true },
              clientPL: { type: "STRING", nullable: true },
              confidence: { type: "NUMBER" },
              needsReview: { type: "BOOLEAN" },
            },
            required: ["username", "clientPL", "confidence", "needsReview"],
          },
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });

    if (!response.ok) {
      throw new Error(`AI Vision provider returned HTTP ${response.status}.`);
    }
    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    if (!text) throw new Error("AI Vision provider returned an empty response.");
    return { result: parseAiVisionJson(text), provider: config.provider, model: config.model };
  }

  // OpenAI or OpenAI-compatible Chat Completions endpoint
  const endpoint = `${config.baseUrl}/chat/completions`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      max_tokens: 200,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: VISION_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: promptText },
            ...images.map((img) => ({
              type: "image_url",
              image_url: { url: img.parsed.dataUrl, detail: "high" },
            })),
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (!response.ok) {
    throw new Error(`AI Vision provider returned HTTP ${response.status}.`);
  }
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = payload.choices?.[0]?.message?.content ?? "";
  if (!text) throw new Error("AI Vision provider returned an empty response.");
  return { result: parseAiVisionJson(text), provider: config.provider, model: config.model };
}
