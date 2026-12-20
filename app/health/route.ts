import { connection } from "next/server";

import { healthOf } from "@/lib/server/health";

/** GET /health: 200 when the server is up and configured, 503 when its configuration is invalid. Never cached, never shows values. */
export async function GET() {
  // Read the live environment on every request, so a check reflects this server now.
  await connection();
  const { status, body } = healthOf();
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
