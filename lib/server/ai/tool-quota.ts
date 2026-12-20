import { singleton } from "@/lib/server/cache";
import { createLimiter } from "@/lib/server/sites/limits";

const limiter = singleton("interactive-ai-limiter", createLimiter);

export function limitToolRequests(ip: string) {
  limiter.enforce([[`ip:${ip}`, { max: 12, windowMs: 60 * 60_000 }]]);
}

export function reserveToolCall() {
  // Two jobs to an answer: about sixty answers a day, shared by every visitor.
  limiter.enforce([["model-calls", { max: 120, windowMs: 24 * 60 * 60_000 }]], "The AI tools reached today's allowance. Try again later.");
}
