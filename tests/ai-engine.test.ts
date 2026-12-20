/**
 * The orchestrator engine (lib/server/ai/engine.ts), with every provider faked at
 * the HTTP level: plan validation and repair, parallel steps and dependency
 * order, the reviewer's quality gate, retries then reassignment then escalation,
 * a writer dying mid-run, 429s, missed heartbeats and recovery, the daily budget,
 * and the audit log every run leaves.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { audited, memoryAuditSink, provesLiveAi, setAuditSink } from "@/lib/server/ai/audit";
import { dealEvenly, EngineFailure, isEven, planSchema, runEngine, type EngineTask } from "@/lib/server/ai/engine";
import { createAiClient, type AiClientOptions, type AiLogEvent } from "@/lib/server/ai/providers";
import { recordCall } from "@/lib/server/ai/audit";
import { ALL_KEYS, fakeProviders, testClientOptions, type FakeCall, type FakeReply } from "./helpers/fake-ai";

type Kind = "a" | "b" | "c" | "d" | "e" | "f" | "g";
const KINDS: Kind[] = ["a", "b", "c", "d", "e", "f", "g"];

/** A small task: steps of the kinds asked for, each writing {"text":"<kind> done"}. */
function task(kinds: Kind[], mustFollow: [Kind, Kind][] = []): EngineTask<Kind, { text: string }> {
  return {
    feature: "test",
    roles: { planner: "assist-planner", worker: "assist-worker", reviewer: "assist-reviewer" },
    kinds,
    required: kinds,
    mustFollow,
    plan: { system: "You plan a Monday Brief test.", prompt: "<facts>\n[]\n</facts>" },
    work: (step, inputs, redo) => ({
      system: `You write one part of a Monday Brief. STEP=${step.kind}`,
      prompt: `<inputs>\n${inputs.map((i) => i.output.text).join("|")}\n</inputs>${redo ? `\n<problem>\n${redo.problem}\n</problem>` : ""}`,
      schema: z.object({ text: z.string().min(3) }),
    }),
    review: { system: "You review a Monday Brief.", context: "", show: (_s, o) => o.text },
  };
}

const kindOf = (call: FakeCall) => /STEP=(\w)/.exec(call.system)?.[1] ?? "";
const ids = (call: FakeCall) => [...call.prompt.matchAll(/<output id="(s\d+)"/g)].map((m) => m[1]);

function planOf(kinds: Kind[], deps: Record<string, string[]> = {}) {
  return { steps: kinds.map((kind, i) => ({ id: `s${i + 1}`, kind, focus: "", dependsOn: deps[`s${i + 1}`] ?? [] })) };
}

/** Plans the given steps, writes each, approves everything. */
function behaved(plan: ReturnType<typeof planOf>) {
  return (call: FakeCall): FakeReply => {
    if (call.role === "assist-planner") return { json: plan };
    if (call.role === "assist-worker") return { json: { text: `${kindOf(call)} done` } };
    if (call.role === "assist-reviewer") return { json: { reviews: ids(call).map((id) => ({ id, ok: true, score: 5, problem: "" })) } };
    if (call.role === "assist-split") {
      const writers = /Writers still working: (.+)/.exec(call.prompt)![1].split(", ");
      const steps = /Unfinished steps: (.+)/.exec(call.prompt)![1].split(", ");
      return { json: { assignments: writers.map((writer, w) => ({ writer, ids: steps.filter((_, i) => i % writers.length === w) })) } };
    }
    return { status: 500 };
  };
}

/** Three writers, so seven steps leave the dead one with two unfinished steps to share out. */
const THREE_WRITERS = { gemini: ALL_KEYS.gemini, groq: ALL_KEYS.groq, nvidia: ALL_KEYS.nvidia };

function setup(handler: (call: FakeCall) => FakeReply | Promise<FakeReply>, extra: { now?: () => number; keys?: AiClientOptions["keys"] } = {}) {
  const fake = fakeProviders(handler);
  const events: AiLogEvent[] = [];
  const client = createAiClient(
    testClientOptions(fake.fetchImpl, {
      keys: extra.keys ?? ALL_KEYS,
      log: (e) => {
        events.push(e);
        recordCall(e);
      },
      ...(extra.now ? { now: extra.now } : {}),
    }).options,
  );
  return { client, calls: fake.calls, events };
}

describe("the plan", () => {
  it("validates the plan and sends an invalid one back with its problems until it is repaired", async () => {
    let tries = 0;
    const good = planOf(["a", "b"]);
    const s = setup((call) => {
      if (call.role === "assist-planner" && tries++ === 0) return { json: { steps: [{ id: "s1", kind: "a", dependsOn: ["s2"] }, { id: "s2", kind: "b", dependsOn: ["s1"] }] } };
      return behaved(good)(call);
    });
    const result = await runEngine({ client: s.client }, task(["a", "b"]));
    const plans = s.calls.filter((c) => c.role === "assist-planner");
    expect(plans).toHaveLength(2);
    expect(plans[1].prompt).toContain("Your previous reply was rejected");
    expect(plans[1].prompt).toContain("loop");
    expect(result.steps.map((x) => x.output.text)).toEqual(["a done", "b done"]);
  });

  it.each([
    ["an unknown kind", { steps: [{ id: "s1", kind: "z" }] }, /kind/],
    ["a dependency that isn't in the plan", { steps: [{ id: "s1", kind: "a", dependsOn: ["s9"] }] }, /not in the plan/],
    ["a missing required kind", { steps: [{ id: "s1", kind: "a" }] }, /needs a step of each kind/],
    ["the same id twice", { steps: [{ id: "s1", kind: "a" }, { id: "s1", kind: "b" }] }, /used twice/],
  ])("refuses %s", (_name, plan, why) => {
    const parsed = planSchema(["a", "b"], ["a", "b"]).safeParse(plan);
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toMatch(why);
  });

  it("repairs what code safely can: case and a step depending on itself", () => {
    const parsed = planSchema(["a", "b"], ["a", "b"]).parse({ steps: [{ id: "s1", kind: " A ", dependsOn: ["s1"] }, { id: "s2", kind: "b" }] });
    expect(parsed.steps[0]).toMatchObject({ kind: "a", dependsOn: [] });
  });

  it("ends honestly when no planner can be reached", async () => {
    const s = setup((call) => (call.role === "assist-planner" ? { status: 503 } : behaved(planOf(["a"]))(call)));
    await expect(runEngine({ client: s.client }, task(["a"]))).rejects.toMatchObject({ reason: "ai_down" });
    expect(s.calls.some((c) => c.role === "assist-worker")).toBe(false);
  });
});

describe("running the steps", () => {
  it("runs independent steps at the same time on different writers, and a dependent step only after them", async () => {
    const timeline: string[] = [];
    const plan = planOf(["a", "b", "c", "d"], { s4: ["s1", "s2", "s3"] });
    const s = setup(async (call) => {
      if (call.role !== "assist-worker") return behaved(plan)(call);
      timeline.push(`start ${kindOf(call)}`);
      await new Promise((r) => setTimeout(r, 25));
      timeline.push(`end ${kindOf(call)}`);
      return { json: { text: `${kindOf(call)} done` } };
    });
    const result = await runEngine({ client: s.client }, task(["a", "b", "c", "d"]));
    // a, b and c all started before any of them finished.
    expect(timeline.slice(0, 3).sort()).toEqual(["start a", "start b", "start c"]);
    // d started only once a, b and c had all finished, and was given their outputs.
    expect(timeline.indexOf("start d")).toBeGreaterThan(Math.max(timeline.indexOf("end a"), timeline.indexOf("end b"), timeline.indexOf("end c")));
    expect(s.calls.find((c) => kindOf(c) === "d")!.prompt).toContain("a done|b done|c done");
    expect(new Set(result.steps.map((x) => x.agent))).toEqual(new Set(["groq", "gemini", "nvidia", "openrouter"]));
  });

  it("adds the dependencies a task always needs, whatever the planner said", async () => {
    const s = setup(behaved(planOf(["a", "b"])));
    const result = await runEngine({ client: s.client }, task(["a", "b"], [["b", "a"]]));
    expect(result.plan.find((x) => x.kind === "b")!.dependsOn).toEqual(["s1"]);
  });
});

describe("the quality gate", () => {
  it("sends back an output the reviewer scores under four, with the problem, and keeps the rewrite", async () => {
    let first = true;
    const s = setup((call) => {
      if (call.role === "assist-reviewer" && first) {
        first = false;
        return { json: { reviews: ids(call).map((id) => ({ id, ok: true, score: 3, problem: "invents a number" })) } };
      }
      return behaved(planOf(["a"]))(call);
    });
    const result = await runEngine({ client: s.client }, task(["a"]));
    const writes = s.calls.filter((c) => c.role === "assist-worker");
    expect(writes).toHaveLength(2);
    expect(writes[1].prompt).toContain("invents a number");
    expect(result.steps[0]).toMatchObject({ score: 5, attempts: 2 });
    expect(result.notes.join(" ")).toMatch(/sent work back/);
  });

  it("retries twice with the same writer, then hands it to another, then escalates", async () => {
    const s = setup((call) => (call.role === "assist-reviewer" ? { json: { reviews: ids(call).map((id) => ({ id, ok: false, score: 2, problem: "bad" })) } } : behaved(planOf(["a"]))(call)));
    const failure = await runEngine({ client: s.client }, task(["a"])).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(EngineFailure);
    expect(failure).toMatchObject({ reason: "escalated", step: "s1" });
    const writers = s.calls.filter((c) => c.role === "assist-worker").map((c) => c.provider);
    expect(writers).toHaveLength(4);
    expect(writers.slice(0, 3)).toEqual([writers[0], writers[0], writers[0]]);
    expect(writers[3]).not.toBe(writers[0]);
  });

  it("gives an output that never passes the checks to one other writer, then escalates", async () => {
    const s = setup((call) => (call.role === "assist-worker" ? { json: { text: "" } } : behaved(planOf(["a"]))(call)));
    await expect(runEngine({ client: s.client }, task(["a"]))).rejects.toMatchObject({ reason: "escalated" });
    expect(new Set(s.calls.filter((c) => c.role === "assist-worker").map((c) => c.provider)).size).toBe(2);
  });

  it("shows nothing unchecked when no reviewer can be reached", async () => {
    const s = setup((call) => (call.role === "assist-reviewer" ? { status: 503 } : behaved(planOf(["a"]))(call)));
    await expect(runEngine({ client: s.client }, task(["a"]))).rejects.toMatchObject({ reason: "ai_down" });
  });
});

describe("failover", () => {
  it("shares a writer's unfinished steps equally when it dies mid-run, and keeps what it finished", async () => {
    // Seven steps over three writers: Groq gets s1, s4 and s7. It finishes s1, then dies.
    const plan = planOf(["a", "b", "c", "d", "e", "f", "g"], { s4: ["s1", "s2", "s3"], s5: ["s1", "s2", "s3"], s6: ["s1", "s2", "s3"], s7: ["s1", "s2", "s3"] });
    let groq = 0;
    const s = setup((call) => (call.role === "assist-worker" && call.provider === "groq" && ++groq > 1 ? { status: 401 } : behaved(plan)(call)), { keys: THREE_WRITERS });
    const result = await runEngine({ client: s.client }, task(KINDS));
    expect(result.steps).toHaveLength(7);
    expect(result.steps.find((x) => x.step.id === "s1")).toMatchObject({ agent: "groq", output: { text: "a done" } });
    // Gemini was asked to split Groq's two unfinished steps between the other two.
    const split = s.calls.find((c) => c.role === "assist-split")!;
    expect(split.provider).toBe("gemini");
    expect(split.prompt).toContain("Unfinished steps: s4, s7");
    const moved = result.steps.filter((x) => ["s4", "s7"].includes(x.step.id)).map((x) => x.agent);
    expect(new Set(moved)).toEqual(new Set(["gemini", "nvidia"]));
    expect(result.notes.join(" ")).toMatch(/Groq stopped responding/);
  });

  it("checks Gemini's split is fair and does it in code when it isn't", async () => {
    const plan = planOf(["a", "b", "c", "d", "e", "f", "g"], { s4: ["s1", "s2", "s3"], s5: ["s1", "s2", "s3"], s6: ["s1", "s2", "s3"], s7: ["s1", "s2", "s3"] });
    let groq = 0;
    const s = setup((call) => {
      if (call.role === "assist-split") return { json: { assignments: [{ writer: "gemini", ids: ["s4", "s7"] }, { writer: "nvidia", ids: [] }] } };
      return call.role === "assist-worker" && call.provider === "groq" && ++groq > 1 ? { status: 401 } : behaved(plan)(call);
    }, { keys: THREE_WRITERS });
    const result = await runEngine({ client: s.client }, task(KINDS));
    const moved = result.steps.filter((x) => ["s4", "s7"].includes(x.step.id)).map((x) => x.agent);
    expect(new Set(moved).size).toBe(2);
  });

  it("deals any number of steps so no writer has more than one more than another", () => {
    for (let n = 0; n < 12; n++) {
      for (const writers of [["groq"], ["groq", "nvidia"], ["groq", "openrouter", "nvidia"]] as const) {
        expect(isEven(dealEvenly(Array.from({ length: n }, (_, i) => i), [...writers]))).toBe(true);
      }
    }
  });

  it("waits out a 429 and carries on with the same writer", async () => {
    let limited = false;
    const s = setup((call) => {
      if (call.role === "assist-worker" && !limited) {
        limited = true;
        return { status: 429, retryAfter: "1" };
      }
      return behaved(planOf(["a"]))(call);
    });
    const result = await runEngine({ client: s.client }, task(["a"]));
    expect(result.steps[0].agents).toHaveLength(1);
    expect(s.events.filter((e) => e.role === "assist-worker").map((e) => e.error ?? "ok")).toEqual(["RATE_LIMITED", "ok"]);
  });

  it("treats a writer that misses its heartbeat as down and hands its step on", async () => {
    const plan = planOf(["a"]);
    const s = setup((call) => (call.role === "assist-worker" && call.provider === "groq" ? new Promise<FakeReply>(() => {}) : behaved(plan)(call)));
    const started = performance.now();
    const result = await runEngine({ client: s.client, timing: { heartbeatMs: 150 } }, task(["a"]));
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(result.steps[0].agents).toEqual(["groq", result.steps[0].agent]);
    expect(result.steps[0].agent).not.toBe("groq");
  });

  it("brings a writer with a rejected key back once its cooldown is over", async () => {
    let clock = 1_000_000;
    let keyFixed = false;
    const s = setup((call) => (call.role === "assist-worker" && call.provider === "groq" && !keyFixed ? { status: 401 } : behaved(planOf(["a", "b", "c"]))(call)), { now: () => clock });
    await runEngine({ client: s.client }, task(["a", "b", "c"]));
    expect(s.client.available(["groq", "openrouter", "nvidia"])).not.toContain("groq");
    keyFixed = true;
    clock += 11 * 60_000;
    expect(s.client.available(["groq", "openrouter", "nvidia"])).toContain("groq");
    const again = await runEngine({ client: s.client }, task(["a", "b", "c"]));
    expect(again.steps.map((x) => x.agent)).toContain("groq");
  });

  it("ends honestly, with no output, when every writer is down", async () => {
    const s = setup((call) => (call.role === "assist-worker" ? { status: 503 } : behaved(planOf(["a"]))(call)));
    await expect(runEngine({ client: s.client }, task(["a"]))).rejects.toMatchObject({ reason: "ai_down" });
  });
});

describe("the daily budget", () => {
  it("stops before the job that would go over, and says so", async () => {
    let jobs = 0;
    const s = setup(behaved(planOf(["a", "b"])));
    await expect(runEngine({ client: s.client, allow: () => ++jobs <= 2 }, task(["a", "b"]))).rejects.toMatchObject({ reason: "budget" });
    // The plan and one writer ran; nothing after the cap.
    expect(s.calls.length).toBeLessThanOrEqual(3);
  });
});

describe("the audit log", () => {
  it("records the planner, each worker with its step, and each reviewer score, from real HTTP calls", async () => {
    const sink = memoryAuditSink();
    setAuditSink(sink);
    try {
      const plan = planOf(["a", "b", "c"]);
      const s = setup(behaved(plan));
      await audited({ feature: "test", businessId: "demo-liv-bakery" }, () => runEngine({ client: s.client }, task(["a", "b", "c"])));
      const [run] = sink.runs;
      expect(run).toMatchObject({ feature: "test", businessId: "demo-liv-bakery", outcome: "ai" });
      expect(provesLiveAi(run)).toMatchObject({ plan: 1, work: 3, review: 1, ok: true });
      const plannerCall = run.calls.find((c) => c.stage === "plan")!;
      expect(plannerCall).toMatchObject({ provider: "gemini", host: "generativelanguage.googleapis.com", step: "plan" });
      expect(plannerCall.tokensIn).toBeGreaterThan(0);
      expect(plannerCall.tokensOut).toBeGreaterThan(0);
      const work = run.calls.filter((c) => c.stage === "work");
      expect(work.map((c) => c.step).sort()).toEqual(["s1", "s2", "s3"]);
      expect(new Set(work.map((c) => c.host))).toEqual(new Set(["api.groq.com", "generativelanguage.googleapis.com", "integrate.api.nvidia.com"]));
      expect(run.scores.map((x) => x.step).sort()).toEqual(["s1", "s2", "s3"]);
      expect(run.scores.every((x) => x.score === 5 && x.reviewer === "gemini")).toBe(true);
      // Content-free: no prompt, reply or key anywhere in it.
      const text = JSON.stringify(run);
      expect(text).not.toMatch(/done|Monday Brief|test-.*-key/);
    } finally {
      setAuditSink(null);
    }
  });

  it("files a failed run as an error with its reason", async () => {
    const sink = memoryAuditSink();
    setAuditSink(sink);
    try {
      const s = setup(() => ({ status: 503 }));
      await audited({ feature: "test", businessId: "demo-liv-bakery" }, () => runEngine({ client: s.client }, task(["a"]))).catch(() => null);
      expect(sink.runs[0]).toMatchObject({ outcome: "error", reason: "ai_down" });
      expect(sink.runs[0].calls.every((c) => !c.ok)).toBe(true);
    } finally {
      setAuditSink(null);
    }
  });
});
