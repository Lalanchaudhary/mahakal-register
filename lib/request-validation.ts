import type { NextRequest } from "next/server";

export async function readJsonBody(request: NextRequest, maxBytes = 1_000_000): Promise<
  | { success: true; data: unknown }
  | { success: false; message: string; status: 400 | 413 }
> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { success: false, message: "Request body is too large.", status: 413 };
  }
  if (!request.body) return { success: false, message: "Request body is required.", status: 400 };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { success: false, message: "Request body is too large.", status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { success: false, message: "Could not read request body.", status: 400 };
  }

  try {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { success: true, data: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return { success: false, message: "Request body must contain valid JSON.", status: 400 };
  }
}
