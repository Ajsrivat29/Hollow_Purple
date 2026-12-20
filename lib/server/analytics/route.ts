/**
 * What the /api/analytics routes share. Requests are handed to the service
 * unread: it checks the sign-in before it looks at anything they carry.
 */
import { z } from "zod";

import { readJson } from "../sites/http.ts";

export const queryOf = (req: Request) => Object.fromEntries(new URL(req.url).searchParams);
export const bodyOf = (req: Request, maxBytes = 2_000) => () => readJson(req, z.unknown(), maxBytes);
