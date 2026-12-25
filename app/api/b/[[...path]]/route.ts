import { getRuntime } from "@/lib/server/sites/runtime";

/** Amicable's workspace API for the signed-in owner's business. See lib/server/amicable/service.ts. */
async function handle(req: Request) {
  // Read before anything can be caught: at build time this is how Next learns the route is dynamic.
  req.headers.get("cookie");
  return (await getRuntime().amicable()).owner(req);
}

export { handle as DELETE, handle as GET, handle as PATCH, handle as POST, handle as PUT };
export const maxDuration = 60;
