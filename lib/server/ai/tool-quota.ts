import { getRuntime } from "@/lib/server/sites/runtime";

export async function limitToolRequests(ip: string): Promise<void> {
  await getRuntime().limiter.enforceAsync([[`tool:ip:${ip}`, { max: 12, windowMs: 60 * 60_000 }]]);
}

export async function reserveToolCall(): Promise<void> {
  // Two jobs to an answer: about sixty answers a day, shared by every visitor.
  await getRuntime().limiter.enforceAsync(
    [["tool:model-calls", { max: 120, windowMs: 24 * 60 * 60_000 }]],
    "The AI tools reached today's allowance. Try again later.",
  );
}
