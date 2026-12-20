import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { writeAtomic } from "@/lib/server/sites/store";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "essex-atomic-"));
  file = path.join(dir, "draft.json");
  await writeFile(file, "previous");
  vi.mocked(rename).mockClear();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function diskError(code: string) {
  return Object.assign(new Error("File rename failed"), { code });
}

it("retries an atomic replacement when the destination is briefly busy", async () => {
  vi.mocked(rename).mockRejectedValueOnce(diskError(process.platform === "win32" ? "EPERM" : "EBUSY"));

  await writeAtomic(file, "updated");

  expect(rename).toHaveBeenCalledTimes(2);
  expect(await readFile(file, "utf8")).toBe("updated");
  expect(await readdir(dir)).toEqual(["draft.json"]);
});

it("keeps the previous file and cleans up when a rename fails permanently", async () => {
  vi.mocked(rename).mockRejectedValueOnce(diskError("EROFS"));

  await expect(writeAtomic(file, "invalid")).rejects.toMatchObject({ code: "EROFS" });

  expect(rename).toHaveBeenCalledTimes(1);
  expect(await readFile(file, "utf8")).toBe("previous");
  expect(await readdir(dir)).toEqual(["draft.json"]);
});
