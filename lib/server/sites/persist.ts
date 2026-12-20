/**
 * A small JSON file that keeps short-lived server state (pending codes, rate
 * limit counts) across restarts. Synchronous, so the services using it stay
 * simple. If the disk can't be written the server carries on from memory.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export function stateFile<T>(file: string) {
  let warned = false;
  return {
    read(): T | null {
      try {
        return JSON.parse(readFileSync(file, "utf8")) as T;
      } catch {
        return null; // missing or damaged: start empty
      }
    },
    write(value: T): void {
      try {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
        renameSync(`${file}.tmp`, file);
      } catch (err) {
        if (!warned) console.warn(`[state] could not save ${path.basename(file)}: ${(err as NodeJS.ErrnoException).code ?? "error"}`);
        warned = true;
      }
    },
  };
}
