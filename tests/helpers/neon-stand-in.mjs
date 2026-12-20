/**
 * A stand-in for Neon on this machine, for tests: a real Postgres engine
 * (PGlite) behind the small part of Neon's SQL-over-HTTP protocol the app uses.
 * Nothing here talks to Neon.
 */
import { createServer } from "node:http";

import { PGlite } from "@electric-sql/pglite";

const TEXT = 25;

export async function startNeonStandIn(port = 0) {
  const db = new PGlite();
  await db.waitReady;
  const state = { down: false, statements: [] };

  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const reply = (status, value) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (state.down) return reply(503, { message: "the stand-in database is switched off" });
    try {
      const { query, params = [] } = JSON.parse(body);
      state.statements.push(query);
      const result = await db.query(query, params, { rowMode: "array" });
      // Neon is asked for raw text, so everything goes back as text.
      const rows = result.rows.map((row) => row.map((v) => (v === null ? null : v instanceof Date ? v.toISOString() : String(v))));
      reply(200, { command: "SELECT", rowCount: rows.length, fields: result.fields.map((f) => ({ name: f.name, dataTypeID: TEXT })), rows });
    } catch (err) {
      reply(400, { message: err.message });
    }
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));

  return {
    db,
    state,
    endpoint: `http://127.0.0.1:${server.address().port}/sql`,
    /** The settings that make the app keep its data here. */
    env: () => ({
      DATA_STORE: "database",
      DATABASE_URL: "postgresql://tester:not-a-secret@db.localtest.example/essex",
      NEON_LOCAL_ENDPOINT: `http://127.0.0.1:${server.address().port}/sql`,
    }),
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}
