import assert from "node:assert/strict";
import test from "node:test";
import { parseAiVisionJson, resolveVisionConfig, validateCroppedDataUrl } from "./ai-vision";

test("vision config stays disabled unless provider and API key are configured", () => {
  assert.deepEqual(resolveVisionConfig({} as NodeJS.ProcessEnv), {
    configured: false,
    provider: "none",
    model: null,
    baseUrl: null,
  });

  assert.deepEqual(
    resolveVisionConfig({
      OCR_VISION_PROVIDER: "openai",
      OCR_VISION_API_KEY: "",
    } as unknown as NodeJS.ProcessEnv),
    {
      configured: false,
      provider: "none",
      model: null,
      baseUrl: null,
    },
  );

  const gemini = resolveVisionConfig({
    OCR_VISION_PROVIDER: "gemini",
    OCR_VISION_API_KEY: "secret-key-not-exposed",
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(gemini.configured, true);
  assert.equal(gemini.provider, "gemini");
  assert.equal(gemini.model, "gemini-2.5-flash");
  assert.equal("apiKey" in gemini, false);

  const invalidCompat = resolveVisionConfig({
    OCR_VISION_PROVIDER: "openai-compatible",
    OCR_VISION_API_KEY: "secret",
    OCR_VISION_BASE_URL: "http://untrusted.example.com/v1",
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(invalidCompat.configured, false);
});

test("AI Vision JSON parser validates structured output and nulls uncertain or invented values", () => {
  const clean = parseAiVisionJson(
    '```json\n{"username":"1RGANIL50MJA","clientPL":"-12,450.50","confidence":94,"needsReview":false}\n```',
  );
  assert.deepEqual(clean, {
    username: "1RGANIL50MJA",
    clientPL: "-12,450.50",
    confidence: 94,
    needsReview: false,
  });

  const lowConf = parseAiVisionJson(
    '{"username":"AAKASHTH","clientPL":"500","confidence":60,"needsReview":false}',
  );
  assert.equal(lowConf.needsReview, true);

  const invalidFields = parseAiVisionJson(
    '{"username":"bad?name!","clientPL":"Balance 900","confidence":95,"needsReview":false}',
  );
  assert.equal(invalidFields.username, null);
  assert.equal(invalidFields.clientPL, null);
  assert.equal(invalidFields.needsReview, true);
});

test("validateCroppedDataUrl accepts valid base64 PNG/JPEG/WEBP and rejects non-images", () => {
  const validPng = "data:image/png;base64,iVBORw0KGgo=";
  assert.ok(validateCroppedDataUrl(validPng));
  assert.equal(validateCroppedDataUrl("https://example.com/image.png"), null);
  assert.equal(validateCroppedDataUrl("data:text/plain;base64,SGVsbG8="), null);
});
