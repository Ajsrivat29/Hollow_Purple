/**
 * Runs once when the server starts. Validates environment variables with Zod
 * and reports problems by variable NAME only. Values are never printed.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { loadServerEnv } = await import("./lib/server/env");
  const result = loadServerEnv();

  if (!result.ok) {
    const message = `[env] invalid configuration:\n${result.problems.map((p) => `  - ${p}`).join("\n")}`;
    // A broken production config should stop the deploy, not run half-configured.
    if (process.env.NODE_ENV === "production") throw new Error(message);
    console.error(message);
    return;
  }

  if (!result.env.mail) {
    console.warn("[env] no email provider set: owner sign-in and listing claims can't send codes until SMTP or Resend is configured.");
  }

  const { env } = result;
  if (env.radarMorning) {
    // Reply Radar's morning run. The service decides whether it is morning and whether anything is new; it never sends.
    const sweep = async () => {
      try {
        const { getRuntime } = await import("./lib/server/sites/runtime");
        await getRuntime().radar.morning();
      } catch (err) {
        console.error(`[radar] event=morning_failed error=${(err as Error).name}`);
      }
    };
    setInterval(sweep, 10 * 60_000).unref();
  }

  const missing = [
    !env.groqKey && "GROQ_API_KEY",
    !env.geminiKey && "GEMINI_API_KEY",
    !env.openrouterKey && "OPENROUTER_API_KEY",
    !env.nvidiaKey && "NVIDIA_API_KEY",
  ].filter(Boolean);
  if (missing.length === 4) {
    console.warn("[env] no AI key set: the free website builder is disabled until one is.");
  } else if (missing.length) {
    console.warn(`[env] ${missing.join(", ")} not set: the other AI providers share that work.`);
  }
  if (env.geminiSpareKeys.length) {
    console.log(`[env] ${env.geminiSpareKeys.length + 1} Gemini keys set: they are used in turn. Free limits are counted per Google project.`);
  }
  if (process.env.OFFER_SCAN_ENABLED === "true") {
    const { startOfferWorker } = await import("./lib/server/offer-worker");
    try {
      startOfferWorker();
    } catch (error) {
      if (error instanceof Error) console.warn(`[offers] ${error.message}`);
    }
  }
}
