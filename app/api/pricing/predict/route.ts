import { NextResponse } from "next/server";

import { GetDBUser } from "@/app/actions/user_action";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const RATE_LIMIT = { limit: 120, windowMs: 60 * 1000 };

function jsonError(message: string, status: number, headers?: HeadersInit) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

export async function POST(req: Request) {
  const dbUser = await GetDBUser();
  if (!dbUser) {
    return jsonError("Unauthorized", 401);
  }

  const limit = rateLimit(`pricing:${dbUser.id}`, RATE_LIMIT);
  if (!limit.success) {
    return jsonError("Too many pricing requests. Please slow down.", 429, {
      "Retry-After": String(limit.retryAfterSeconds),
    });
  }
  console.info("Legacy pricing prediction requested; validated requirement analysis is required.", {
    userId: dbUser.id,
    clientIp: getClientIp(req),
  });
  return jsonError("Analyze and complete the order requirements before requesting an estimate.", 409);
}
