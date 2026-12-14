/**
 * Reads a JSON request body, stopping once it passes `maxBytes`, so an
 * oversized payload is rejected before it is buffered whole and parsed.
 * Anything but a JSON object is a 400.
 */
export const MAX_JSON_BODY_BYTES = 16 * 1024;

export type JsonBodyResult = { ok: true; value: unknown } | { ok: false; response: Response };

function tooLarge(maxBytes: number): JsonBodyResult {
  return {
    ok: false,
    response: Response.json(
      { error: `request body must be at most ${maxBytes} bytes` },
      { status: 413 },
    ),
  };
}

export async function readJsonBody(
  request: Request,
  maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<JsonBodyResult> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return tooLarge(maxBytes);

  const chunks: Uint8Array[] = [];
  let total = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return tooLarge(maxBytes);
      }
      chunks.push(value);
    }
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return { ok: true, value };
    }
  } catch {
    // fall through to the 400 below
  }
  return {
    ok: false,
    response: Response.json({ error: "invalid JSON body" }, { status: 400 }),
  };
}
