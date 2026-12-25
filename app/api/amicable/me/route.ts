import { getRuntime } from "@/lib/server/sites/runtime";

/** GET /api/amicable/me — the signed-in owner and their business, as Amicable's screens expect them. */
export async function GET(req: Request) {
  req.headers.get("cookie");
  return (await getRuntime().amicable()).me(req);
}
