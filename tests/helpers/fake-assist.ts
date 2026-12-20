/**
 * A well-behaved fake for the owner assistants' roles (planner, worker, reviewer,
 * split), built only from what each prompt carries: fact ids, neighbor keys,
 * output ids. Tests override one role at a time to make it misbehave.
 */
import type { FakeCall, FakeReply } from "./fake-ai";

const block = (prompt: string, tag: string) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? "";

export const factIdsIn = (call: FakeCall): string[] => {
  const facts = block(call.prompt, "facts");
  if (facts) return (JSON.parse(facts) as { id: string }[]).map((f) => f.id);
  const figures = block(call.prompt, "figures");
  return figures ? (JSON.parse(figures) as { figures: { id: string }[] }).figures.map((f) => f.id) : [];
};

export const businessIn = (call: FakeCall) => block(call.prompt, "business").split(" (")[0].trim();
export const neighborKeysIn = (call: FakeCall) => [...block(call.prompt, "neighbors").matchAll(/^(n\d+):/gm)].map((m) => m[1]);
export const outputIdsIn = (call: FakeCall) => [...call.prompt.matchAll(/<output id="(s\d+)"/g)].map((m) => m[1]);

/** Which feature a planner call is for, and the kinds it must plan. */
export function kindsFor(call: FakeCall): string[] {
  const m = /Step kinds you may use: ([^.]+)\./.exec(call.system);
  return m ? m[1].split(", ") : [];
}

/** A plan that satisfies the rules: every kind once, in order, the last depending on the rest when it must. */
export function planFor(call: FakeCall) {
  const kinds = kindsFor(call);
  const steps = kinds.map((kind, i) => ({ id: `s${i + 1}`, kind, focus: `focus on ${kind}`, dependsOn: [] as string[] }));
  return { steps };
}

/** Which step a worker call is for. */
export function stepOf(call: FakeCall): string {
  const s = call.system;
  if (s.includes("what went well")) return "wins";
  if (s.includes("slipped or needs an eye")) return "watch";
  if (s.includes("short things to do this week")) return "actions";
  if (s.includes("ONE opening line")) return "opener";
  if (s.includes("Your step: the offer")) return "offer";
  if (s.includes("a short post (12 to 60 words)")) return "post";
  if (s.includes("choose one to three businesses")) return "pick";
  if (s.includes("a short, friendly note")) return "pitch";
  if (s.includes("lines on what happened")) return "story";
  if (s.includes("lines on what to do next")) return "next";
  return "unknown";
}

export function workFor(call: FakeCall): unknown {
  const ids = factIdsIn(call);
  const has = (id: string) => ids.includes(id);
  const first = (...wanted: string[]) => wanted.find(has) ?? ids[0];
  const business = businessIn(call);
  switch (stepOf(call)) {
    case "wins":
      return { lines: [`Visits came to {${first("visits_week")}} this week.`] };
    case "watch":
      return { lines: [`Keep an eye on {${first("quiet_window", "slow_day", "low_reviews")}}.`] };
    case "actions":
      return { lines: [`Plan something for {${first("quiet_window", "slow_day")}}.`, "Reply to every new review this week."] };
    case "opener":
      return { lines: [`A steady week at ${business}, with {${first("visits_week")}} visits.`] };
    case "offer":
      return { title: "Afternoon pick-me-up", description: "Come in {quiet_window} and get 10% off any drink with a pastry." };
    case "post":
      return { text: "Our quietest time is {quiet_window}, so we made it worth the trip: 10% off any drink with a pastry. See you soon." };
    case "pick": {
      const keys = neighborKeysIn(call).slice(0, 2);
      return { picks: keys.map((id) => ({ id, reason: "Their customers often want what we sell, and we don't compete." })) };
    }
    case "pitch": {
      const keys = [...block(call.prompt, "inputs").matchAll(/^(n\d+) /gm)].map((m) => m[1]);
      return {
        pitches: keys.map((id) => ({
          id,
          text: `Hello neighbor! We're ${business}, just down the road. We think our customers would enjoy what you do, and yours might like us too. Would you like to display each other's flyers by the counter? Happy to chat whenever suits you. ${business}`,
        })),
      };
    }
    case "story":
      return { lines: [`It was seen {promo_views} times and used {promo_redemptions} times.`, `Visits went from {${first("visits_before", "promo_views")}} to {${first("visits_during", "promo_redemptions")}}.`] };
    case "next":
      return { lines: ["Keep it running for now and check again before it ends."] };
    default:
      return {};
  }
}

export function approveAll(call: FakeCall, score = 5): FakeReply {
  return { json: { reviews: outputIdsIn(call).map((id) => ({ id, ok: score >= 4, score, problem: score < 5 ? "could be sharper" : "" })) } };
}

/** Shares unfinished steps out in turn among the writers named in the prompt. */
export function splitFor(call: FakeCall): FakeReply {
  const writers = /Writers still working: (.+)/.exec(call.prompt)![1].split(", ");
  const ids = /Unfinished steps: (.+)/.exec(call.prompt)![1].split(", ");
  const assignments = writers.map((writer) => ({ writer, ids: [] as string[] }));
  ids.forEach((id, i) => assignments[i % writers.length].ids.push(id));
  return { json: { assignments } };
}

export function assistWellBehaved(call: FakeCall): FakeReply {
  if (call.role === "assist-planner") return { json: planFor(call) };
  if (call.role === "assist-split") return splitFor(call);
  if (call.role === "assist-worker") return { json: workFor(call) };
  if (call.role === "assist-reviewer") return approveAll(call);
  return { status: 500 };
}
