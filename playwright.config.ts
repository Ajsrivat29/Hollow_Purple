import path from "node:path";

import { defineConfig } from "@playwright/test";

const APP_PORT = 3100;
const AI_PORT = 4010;
const GOOGLE_PORT = 4011;
/** Made-up values: the stand-in Google below is the only thing that accepts them. */
const GOOGLE = { id: "e2e-google-client-id.apps.test", secret: "e2e-google-client-secret" };
const DATA_DIR = path.join(process.cwd(), ".e2e-data", "sites");

/**
 * End-to-end tests run the real app (in dev mode, on its own port and build
 * folder) against demo businesses, a fake AI server and a fake Google sign-in,
 * using your installed Google Chrome. Nothing here calls Gemini, Groq or Google,
 * and no real key is used.
 *
 *   npm run test:e2e
 *
 * Stop `npm run dev` first only if port 3100 is taken. It does not use 3000.
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    channel: "chrome",
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "node e2e/mock-ai-server.mjs",
      url: `http://127.0.0.1:${AI_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { MOCK_AI_PORT: String(AI_PORT) },
    },
    {
      command: "node e2e/mock-google.mjs",
      url: `http://127.0.0.1:${GOOGLE_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { MOCK_GOOGLE_PORT: String(GOOGLE_PORT), MOCK_GOOGLE_CLIENT_ID: GOOGLE.id, MOCK_GOOGLE_CLIENT_SECRET: GOOGLE.secret },
    },
    {
      command: `npx next dev -H 127.0.0.1 -p ${APP_PORT}`,
      url: `http://localhost:${APP_PORT}`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NEXT_DIST_DIR: ".next-e2e",
        PLACES_DEMO_MODE: "true",
        GROQ_API_KEY: "e2e-groq-key-0000000000000000",
        GEMINI_API_KEY: "e2e-gemini-key-000000000000000",
        // Set, so real spare keys in .env.local are never read, and the key rotation runs.
        GEMINI_API_KEY_2: "e2e-gemini-two-000000000000000",
        GEMINI_API_KEY_3: "e2e-gemini-three-0000000000000",
        ...Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`GEMINI_API_KEY_${i + 4}`, ""])),
        GEMINI_OFFER_FREE_API_KEY: "",
        OFFER_SCAN_ENABLED: "false",
        YELP_API_KEY: "",
        OPENROUTER_API_KEY: "e2e-openrouter-key-00000000000",
        NVIDIA_API_KEY: "e2e-nvidia-key-000000000000000",
        GROQ_BASE_URL: `http://127.0.0.1:${AI_PORT}/groq`,
        GEMINI_BASE_URL: `http://127.0.0.1:${AI_PORT}/gemini`,
        OPENROUTER_BASE_URL: `http://127.0.0.1:${AI_PORT}/openrouter`,
        NVIDIA_BASE_URL: `http://127.0.0.1:${AI_PORT}/nvidia`,
        OTP_DEV_ECHO: "1",
        SESSION_SECRET: "e2e-session-secret-0123456789abcdef0123456789",
        SITES_DATA_DIR: DATA_DIR,
        GOOGLE_OAUTH_CLIENT_ID: GOOGLE.id,
        GOOGLE_OAUTH_CLIENT_SECRET: GOOGLE.secret,
        GOOGLE_OIDC_BASE_URL: `http://127.0.0.1:${GOOGLE_PORT}`,
        GMAIL_ENABLED: "1",
        GMAIL_API_BASE_URL: `http://127.0.0.1:${GOOGLE_PORT}`,
      },
    },
  ],
});
