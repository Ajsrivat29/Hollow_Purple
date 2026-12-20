import { ASSET_HEADERS } from "@/lib/server/sites/page-headers";
import { getRuntime } from "@/lib/server/sites/runtime";

/** GET /b/assets/:businessId/:file — an owner's uploaded photo. File names are content hashes. */
export async function GET(_req: Request, ctx: RouteContext<"/b/assets/[businessId]/[file]">) {
  const { businessId, file } = await ctx.params;
  const asset = await getRuntime().service.asset(businessId, file);
  if (!asset) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(asset.bytes), { status: 200, headers: { ...ASSET_HEADERS, "Content-Type": asset.mime } });
}
