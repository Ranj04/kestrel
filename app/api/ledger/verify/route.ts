import { rateLimitResponse } from "@/lib/ratelimit";
import { verifyDetailed } from "@/lib/ledger";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const limited = rateLimitResponse(request, "ledger-verify");
  if (limited) return limited;

  try {
    return Response.json(verifyDetailed());
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Ledger verification failed" },
      { status: 500 },
    );
  }
}
