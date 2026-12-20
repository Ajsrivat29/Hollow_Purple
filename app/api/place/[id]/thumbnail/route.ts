import { classifyPlace } from "@/config/osm-categories";
import { DIRECTORY_PLACE_ID } from "@/lib/directory-place-id";
import { demoDetails } from "@/lib/server/places/demo";
import { isDemoMode } from "@/lib/server/places/google";
import { toSummary } from "@/lib/server/places/normalize";
import { getLocalDataset } from "@/lib/server/places/osm";
import { renderPlaceThumbnail } from "@/lib/server/places/thumbnail";

async function listingForThumbnail(id: string) {
  if (isDemoMode()) {
    const place = demoDetails(id);
    if (!place) return null;
    const { name, categoryId, isChain } = toSummary(place, () => null);
    return isChain ? null : { name, categoryId };
  }
  if (!DIRECTORY_PLACE_ID.test(id)) return null;
  const place = (await getLocalDataset())?.byId.get(id);
  if (!place || place.isChain) return null;
  return { name: place.name, categoryId: classifyPlace(place.types, place.name) };
}

/** A directory-generated PNG for listings without a usable photo or logo. */
export async function GET(_request: Request, { params }: RouteContext<"/api/place/[id]/thumbnail">) {
  const { id } = await params;
  const listing = id.length <= 128 ? await listingForThumbnail(id) : null;
  if (!listing) return new Response(null, { status: 404 });

  return new Response(await renderPlaceThumbnail(listing.name, listing.categoryId), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800" },
  });
}
