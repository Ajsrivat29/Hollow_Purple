/** Well-behaved fake answers for Reply Radar's agents, for tests that then break one thing. */
import type { FakeCall, FakeReply } from "./fake-ai";

export const blocks = (prompt: string, tag: string) => [...prompt.matchAll(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, "g"))].map((m) => m[1]);

export const messagesIn = (call: FakeCall) =>
  blocks(call.prompt, "message").map((b) => {
    const [id, from, ...text] = b.split("\n");
    return { id: id.replace("id: ", ""), from: from.replace("from: ", ""), text: text.join("\n") };
  });

const kindFor = (text: string) => (/seo|first page of google/i.test(text) ? "spam" : /wrong|disappointed/i.test(text) ? "complaint" : /cater/i.test(text) ? "lead" : /book/i.test(text) ? "booking" : "question");

/** The subject of a message, as a considerate writer would name it. */
const subjectOf = (text: string) => /\b(cater\w*|bread|cakes?|gift cards?|orders?|part(?:y|ies)|lunch|flour|loaf|loaves|parking|nuts?)\b/i.exec(text)?.[0].toLowerCase();

/** Promises nothing, and deals with whatever was asked: price, date, a request, a complaint. */
export const goodReply = (name: string, message = "") =>
  `Hi ${name === "not given" ? "there" : name},\n\nThank you for telling us. I’ll check the price, the date and your request${subjectOf(message) ? ` about the ${subjectOf(message)}` : ""}, then get back to you.\n\nHearth & Crumb Bakery`;

export function planFor(call: FakeCall) {
  return { messages: messagesIn(call).map((m) => ({ id: m.id, kind: kindFor(m.text), urgency: /next|today/i.test(m.text) ? "soon" : "whenever", size: /cater/i.test(m.text) ? "large" : "small", focus: "answer them" })) };
}

export function splitFor(call: FakeCall) {
  const writers = /Writers still working: (.*)/.exec(call.prompt)![1].split(", ");
  const ids = /Unfinished drafts: (.*)/.exec(call.prompt)![1].split(", ");
  return { assignments: writers.map((writer, w) => ({ writer, ids: ids.filter((_, i) => i % writers.length === w) })) };
}

export const draftIds = (call: FakeCall) => blocks(call.prompt, "drafts").map((b) => /id: (m\d+)/.exec(b)![1]);

export function radarWellBehaved(call: FakeCall): FakeReply {
  if (call.role === "radar-planner") return { json: planFor(call) };
  if (call.role === "radar-split") return { json: splitFor(call) };
  if (call.role === "radar-worker") return { json: { reply: goodReply(messagesIn(call)[0].from, messagesIn(call)[0].text) } };
  return { json: { reviews: draftIds(call).map((id) => ({ id, ok: true, score: 5, problem: "" })) } };
}
