import { getRuntime } from "@/lib/server/sites/runtime";

/** A business's customer chat, call and ordering pages. See lib/server/amicable/service.ts. */
async function handle(req: Request) {
  req.headers.get("cookie");
  return (await getRuntime().amicable()).visitor(req);
}

export { handle as GET, handle as POST };
export const maxDuration = 60;
