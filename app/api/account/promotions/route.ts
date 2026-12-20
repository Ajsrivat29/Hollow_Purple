import { removePromotionSchema } from "@/lib/account/api";
import { handleAccount } from "@/lib/server/account/route";
import { readJson } from "@/lib/server/sites/http";
import { promotionInputSchema } from "@/lib/sites/schemas";

/** POST /api/account/promotions — adds a promotion, or changes it when `id` is given. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const input = await readJson(req, promotionInputSchema, 4_000);
    return { body: { account: await rt.account.savePromotion(caller, token, input) } };
  });
}

/** DELETE /api/account/promotions { businessId, id } */
export async function DELETE(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const input = await readJson(req, removePromotionSchema, 2_000);
    return { body: { account: await rt.account.removePromotion(caller, token, input) } };
  });
}
