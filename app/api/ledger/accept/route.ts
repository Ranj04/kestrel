import { readJsonBody } from "@/lib/body";
import { actorFor } from "@/lib/actors";
import { recordAcceptance } from "@/lib/ledger";
import { checkRateLimit } from "@/lib/ratelimit";

export async function POST(request: Request): Promise<Response> {
  const rateLimit = checkRateLimit(request, "ledger-accept");
  if (!rateLimit.allowed) {
    return Response.json(
      { error: "rate limit exceeded" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfter) } },
    );
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.value as { alertId?: unknown; orderId?: unknown; actorId?: unknown };

  if (typeof body.alertId !== "string" || typeof body.orderId !== "string" || typeof body.actorId !== "string") {
    return Response.json({ error: "alertId, orderId, and actorId are required" }, { status: 400 });
  }
  for (const [field, value] of [
    ["alertId", body.alertId],
    ["orderId", body.orderId],
    ["actorId", body.actorId],
  ] as const) {
    if (value.length > 100) {
      return Response.json({ error: `${field} must be at most 100 characters` }, { status: 400 });
    }
  }

  try {
    return Response.json({
      record: recordAcceptance({
        alertId: body.alertId,
        orderId: body.orderId,
        actor: actorFor(body.actorId),
      }),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Acceptance could not be recorded" },
      { status: 400 },
    );
  }
}
