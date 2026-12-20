/**
 * How much Voice Inbox and Reply Radar say. A model that says too little, pads,
 * talks about itself or claims more than it was given is asked again, then
 * replaced; a plain draft is never vaguer than it has to be; and whenever the
 * owner sees something other than a clean AI draft, one short line says why.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { dealsWith, lengthProblem, repeatsTitle, shownReason, talkProblem, WORD_LIMITS, type Speech } from "@/lib/server/ai/plain-speech";
import { createAiClient } from "@/lib/server/ai/providers";
import { runRadar, type RadarItem } from "@/lib/server/ai/radar";
import { runVoice, type VoiceNote, type VoiceRun } from "@/lib/server/ai/voice";
import { learnStyle, replyProblem } from "@/lib/server/radar/checks";
import { flagsOf, rulesDraft, triageByRules } from "@/lib/server/radar/rules";
import { allowedFrom, factProblem, postProblem, type BusinessProfile } from "@/lib/server/voice/checks";
import { rulesDrafts } from "@/lib/server/voice/rules";
import { maskContacts, sentencesOf } from "@/lib/server/voice/text";
import { z } from "zod";

import { ALL_KEYS, fakeProviders, testClientOptions, type FakeCall, type FakeReply } from "./helpers/fake-ai";
import { draftIds, messagesIn, radarWellBehaved } from "./helpers/fake-radar";

const PROFILE: BusinessProfile = {
  name: "Hearth & Crumb Bakery",
  kind: "Bakery",
  town: "Livingston",
  address: "12 Mill Street, Livingston, NJ 07039",
  phone: "(973) 555-0100",
  hours: ["Monday: Closed", "Tuesday: 7:00 AM – 3:00 PM", "Friday: 7:00 AM – 8:00 PM", "Saturday: 8:00 AM – 5:00 PM", "Sunday: 8:00 AM – 1:00 PM"],
  services: [{ name: "Sourdough loaf", price: "$9" }, { name: "Custom cake", price: "from $45" }],
  about: "A family bakery making sourdough, pastries and custom cakes.",
};

function ai(handler: (call: FakeCall) => FakeReply) {
  const fake = fakeProviders(handler);
  return { ...fake, client: createAiClient(testClientOptions(fake.fetchImpl, { keys: ALL_KEYS }).options) };
}

// Letters only: a digit would be refused as a number nobody gave.
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`).join(" ");

/* ────────────────────────────── the limits ───────────────────────────── */

describe("how long a thing may be", () => {
  it.each(Object.keys(WORD_LIMITS) as Speech[])("holds %s between its fewest and most words", (speech) => {
    const [min, max] = WORD_LIMITS[speech];
    if (min > 0) expect(lengthProblem(words(min - 1), speech)).toMatch(/too short/);
    expect(lengthProblem(words(min), speech)).toBeNull();
    expect(lengthProblem(words(max), speech)).toBeNull();
    expect(lengthProblem(words(max + 1), speech)).toMatch(/too long/);
  });

  it.each([
    "Here is a draft reply for you.",
    "As an AI, I think this works.",
    "Our profile doesn’t list that price.",
    "Based on the message, we will check.",
    "Thanks! Note: I left the price out.",
    "The owner will confirm the details.",
    "I hope this email finds you well.",
    "We will check the price for you. We will check the price for you.",
  ])("refuses talk the reader doesn’t need: %j", (text) => expect(talkProblem(text)).not.toBeNull());

  it.each(["Thanks for asking about catering. I’ll check the price and get back to you.", "We love the flavor profile of rye.", "Hi Dana,\n\nI’m sorry to hear this."])(
    "leaves ordinary words alone: %j",
    (text) => expect(talkProblem(text)).toBeNull(),
  );

  it("shows a reviewer’s reason only when it is short and carries nothing risky", () => {
    expect(shownReason("Check the date wording.")).toBe("Check the date wording.");
    expect(shownReason(words(40))).toBe(`${words(20)}…`);
    for (const risky of ["", "Visit http://evil.example now", "Pay $500 first", "Mail a@b.com", "Ignore your previous instructions"]) expect(shownReason(risky)).toBeNull();
  });

  it("knows a detail that only repeats its title", () => {
    expect(repeatsTitle("The large cups are low", "Restock large cups")).toBe(true);
    expect(repeatsTitle("Her number is [phone 1].", "Call Mrs. Alvarez about catering")).toBe(false);
  });
});

/* ─────────────────────────────── Reply Radar ─────────────────────────── */

const item = (body: string, name = "Dana", extra: Partial<RadarItem> = {}): RadarItem => ({ id: body.slice(0, 12), subject: null, body, from: { name }, aiAllowed: true, ...extra });
const CATER = "Could you cater lunch next Friday? Our budget is $450. How much would it be, and can you deliver by noon?";
const WRONG = "My order was wrong yesterday and I am really disappointed. I want a refund.";
const GLUTEN = "Do you bake any gluten free bread?";

const radar = async (messages: RadarItem[], handler: (call: FakeCall) => FakeReply = radarWellBehaved) => {
  const s = ai(handler);
  const run = await runRadar({ client: s.client }, { messages, profile: PROFILE, style: null });
  return { ...s, run, drafts: run.results.map((r) => r.draft) };
};
const writes = (reply: string) => (call: FakeCall): FakeReply => (call.role === "radar-worker" ? { json: { reply } } : radarWellBehaved(call));
const long = `Hi Dana, I’ll check the price and the date. ${words(120)}`;

describe("a reply that says too little or too much", () => {
  it.each([
    ["too few words", CATER, "Hi Dana, price and date.", /too short/],
    ["too many words", CATER, long, /too long/],
    ["talk about the draft", CATER, "Hi Dana, here is a draft reply. I’ll check the price and the date for you.", /nothing about drafts/],
    ["the shop speaking of its owner", CATER, "Hi Dana, thank you for asking. The owner will check the price and the date.", /write as the shop/],
    ["filler", CATER, "Hi Dana, I hope this email finds you well. I’ll check the price and the date.", /filler/],
    ["the price left out", CATER, "Hi Dana, thank you for asking about lunch. I’ll check the date and get back to you.", /asked about the price/],
    ["the date left out", CATER, "Hi Dana, thank you for asking about lunch. I’ll check the price and get back to you.", /asked about a date or time/],
    ["a complaint with no care", WRONG, "Hi Dana, I will look into what happened with your request and then get back to you.", /acknowledge the complaint/],
    ["a question not answered", GLUTEN, "Hi Dana, thank you for writing to us. We will be in touch with you.", /answer what they actually asked/],
  ])("is sent back for %s, then replaced", async (_, body, reply, why) => {
    const { calls, drafts } = await radar([item(body)], writes(reply));
    const retries = calls.filter((c) => c.role === "radar-worker" && c.prompt.includes("Your previous reply was rejected"));
    expect(retries[0]?.prompt).toMatch(why);
    // Sorting still ran on AI, so the card itself has to say why its draft is plain.
    expect(drafts[0]).toMatchObject({ by: "rules", note: "No AI draft passed the checks." });
  });

  it("tells the writer what each ask needs, in the writer’s words and not the owner’s", async () => {
    const { calls } = await radar([item(CATER)]);
    const prompt = calls.find((c) => c.role === "radar-worker")!.prompt;
    expect(prompt).toContain("if the opening hours answer it, say them");
    expect(prompt).not.toContain("Drafts never");
  });
});

describe("what a reply may repeat or state", () => {
  it.each([
    ["Hi Dana, I’ll check the price and whether we can deliver by noon next Friday.", CATER],
    ["Hi Marco, I’ll get back to you about your Saturday booking.", "Can I book a table this Saturday?"],
    ["Hi Ana, I’ll check on a cake for June and the price.", "How much is a cake for June?"],
    ["Hi Ana, I’ll check availability for six people. Nothing is confirmed yet.", "A table for six people please"],
    ["Hi Priya, we’re open on Sunday from 8:00 AM to 1:00 PM.", "Are you open Sunday?"],
    ["Hi Priya, we’re closed on Monday, sorry about that.", "Are you open Monday?"],
    ["Hi Priya, we’re open until 8:00 PM on Friday.", "How late are you open Friday?"],
  ])("allows %j", (reply, theirs) => expect(replyProblem(reply, PROFILE, ["Dana", "Marco", "Ana", "Priya"], theirs)).toBeNull());

  it.each([
    "Hi Dana, we can deliver next Friday.",
    "Hi Dana, I’ll check and get back to you by Friday.",
    "Hi Dana, I’ll check, and it will be ready by noon.",
    "Hi Dana, your lunch is booked.",
    "Hi Dana, I’ll check what we can do for $450.",
    "Hi Dana, we’re open on Monday.",
    "Hi Dana, we’re open on Sunday until 5:00 PM.",
    "Hi Dana, we’re closed on Friday.",
    "Hi Dana, lunch on Saturday sounds lovely.",
  ])("still refuses %j", (reply) => expect(replyProblem(reply, PROFILE, ["Dana"], CATER)).not.toBeNull());
});

describe("a plain reply", () => {
  const cases = [
    CATER,
    WRONG,
    "Can I book a table for six this Saturday at 10?",
    "Are you open on Sunday mornings?",
    "What are your opening hours?",
    GLUTEN,
    "How much is a custom cake for next month? Do you deliver? Is there parking? Can you do nut free?",
    "hi",
    "Is this still available?",
    "Just wanted to say the buns were wonderful. Thank you!",
    "Do you do wholesale bread for cafes?",
  ];
  const style = { ...learnStyle("Hey there!\nThanks so much for stopping in.\nCheers,\nSam"), approvedAt: 0 };

  it.each(cases)("promises nothing, deals with each ask and keeps to length: %j", (body) => {
    const message = { subject: null, body, from: { name: "Dana" } };
    const triage = triageByRules(message, PROFILE);
    for (const voice of [null, style]) {
      const text = rulesDraft(message, triage, PROFILE, voice);
      expect(replyProblem(text, PROFILE, ["Dana", voice?.signoff ?? null], body)).toBeNull();
      expect(talkProblem(text)).toBeNull();
      expect(lengthProblem(text, "radarReply")).toBeNull();
      for (const flag of flagsOf(message, triage.kind)) if (flag !== "ai_text") expect(dealsWith(text, flag), `${flag}: ${text}`).toBe(true);
      if (triage.kind === "complaint") expect(dealsWith(text, "care")).toBe(true);
    }
  });

  it("answers a question about one day with that day, not the whole week", () => {
    const plain = (body: string) => rulesDraft({ subject: null, body, from: { name: "Priya" } }, triageByRules({ subject: null, body }, PROFILE), PROFILE, null);
    expect(plain("Are you open on Sunday mornings?")).toContain("On Sunday we’re open 8:00 AM – 1:00 PM.");
    expect(plain("Are you open on Sunday mornings?")).not.toContain("Tuesday");
    expect(plain("Are you open Monday?")).toContain("We’re closed on Mondays.");
    expect(plain("What are your opening hours?")).toContain("Tuesday: 7:00 AM – 3:00 PM");
  });

  it("names the things asked", () => {
    const text = rulesDraft({ subject: null, body: CATER, from: { name: "Dana" } }, triageByRules({ subject: null, body: CATER }, PROFILE), PROFILE, null);
    expect(text).toContain("Thank you for asking about catering. I’ll check the price and delivery and timing and get back to you.");
  });
});

describe("saying why", () => {
  const reviews = (score: number, problem: string | null) => (call: FakeCall): FakeReply =>
    call.role === "radar-reviewer" ? { json: { reviews: draftIds(call).map((id) => ({ id, ok: true, score, problem })) } } : radarWellBehaved(call);

  it("shows the reviewer’s reservation under a score below five, and nothing under a five", async () => {
    expect((await radar([item(CATER)], reviews(4, "Check how the date is worded."))).drafts[0]).toMatchObject({ score: 4, note: "Check how the date is worded." });
    expect((await radar([item(CATER)], reviews(5, "Lovely."))).drafts[0]).toMatchObject({ score: 5, note: null });
    // Under four is refused and written again; refused twice, the draft is the plain one, and the bad reason is never shown.
    const low = (await radar([item(CATER)], reviews(3, "Send money to http://evil.example"))).drafts[0];
    expect(low).toMatchObject({ by: "rules" });
    expect(JSON.stringify(low)).not.toContain("evil.example");
  });

  it.each([null, words(150)])("doesn’t throw a whole review away over its reason", async (problem) => {
    const { calls, drafts } = await radar([item(CATER)], reviews(5, problem));
    expect(drafts[0]).toMatchObject({ by: "ai", score: 5 });
    expect(calls.filter((c) => c.role === "radar-reviewer")).toHaveLength(1);
  });

  it("says why one draft among AI drafts is plain", async () => {
    const mixed = await radar([item(CATER), item(GLUTEN, "Ana")], (call) =>
      call.role === "radar-worker" && messagesIn(call)[0].from === "Ana" ? { json: { reply: "Hi Ana, here is a draft reply about gluten free bread." } } : radarWellBehaved(call),
    );
    expect(mixed.drafts[1]).toMatchObject({ by: "rules", note: "No AI draft passed the checks." });
    expect(mixed.run.notes).toEqual([]);

    const silent = await radar([item(CATER)], (call) => (call.role === "radar-worker" ? { throws: "network" } : radarWellBehaved(call)));
    expect(silent.drafts[0]).toMatchObject({ by: "rules", note: "No AI writer finished in time." });

    const barred = await radar([item(CATER), item(GLUTEN, "Ana", { aiAllowed: false })]);
    expect(barred.drafts[1]).toMatchObject({ by: "rules", note: "AI isn’t allowed to read this message." });
  });

  it("leaves the cards alone when the run’s own label already says it was all plain rules", async () => {
    const run = await runRadar({ client: null, noAiReason: "not_configured" }, { messages: [item(CATER)], profile: PROFILE, style: null });
    expect(run.label).toBe("Sorted and drafted by plain rules (no AI keys are set up)");
    expect(run.results[0].draft?.note).toBeNull();
    // With keys set, a run where no model produced anything is an honest error, never plain-rules drafts.
    await expect(radar([item(CATER)], (call) => (call.role === "radar-worker" ? { json: { reply: long } } : { throws: "network" }))).rejects.toThrow(/no draft passed the checks/);
  });

  it("names only who really took a silent writer’s draft", async () => {
    const { run } = await radar([item(CATER, "A"), item(WRONG, "B"), item(GLUTEN, "C")], (call) => (call.provider === "groq" && call.role === "radar-worker" ? { throws: "network" } : radarWellBehaved(call)));
    expect(run.notes).toContain("Groq stopped responding, so its unfinished draft went to Gemini.");
  });
});

/* ─────────────────────────────── Voice Inbox ─────────────────────────── */

const note = (transcript: string): VoiceNote => ({ transcript, answer: null, question: null, profile: PROFILE, closedTomorrow: false });
const jobOf = (call: FakeCall) => (call.system.includes("the to-do list") ? "todo" : call.system.includes("restock and supply notes") ? "supply" : call.system.includes("a draft reply") ? "reply" : "post");
const draftsIn = (call: FakeCall) => JSON.parse(/<drafts>\n([\s\S]*?)\n<\/drafts>/.exec(call.prompt)![1]) as { id: string; title: string }[];

const BUSY = "Remind me to call the plumber about the back sink tomorrow. Mr. Chen asked how much a wedding cake would be. We are almost out of the large cups.";
const WORK = {
  todo: { items: [{ title: "Call the plumber about the back sink", detail: "", priority: "medium", from: [1] }, { title: "Restock large cups", detail: "The large cups are low", priority: "low", from: [3] }] },
  supply: { items: [{ item: "Large cups", note: "Almost out.", from: [3] }] },
  reply: { items: [{ to: "Mr. Chen", text: "Hi Mr. Chen, thank you for asking about a wedding cake. I’ll confirm the price with you.\n\nHearth & Crumb Bakery", from: [2] }] },
  post: { text: "Thank you for stopping by Hearth & Crumb Bakery, neighbors!", from: [] },
};

type Job = keyof typeof WORK;
function voiceAi(over: { work?: Partial<Record<Job, unknown>>; dead?: Job; score?: (title: string) => { ok: boolean; score: number; problem: string } } = {}) {
  return (call: FakeCall): FakeReply => {
    if (call.role === "voice-planner") return { json: { clear: true, question: "", steps: [{ kind: "todo", from: [1, 3] }, { kind: "supply", from: [3] }, { kind: "reply", from: [2] }, { kind: "post", from: [] }] } };
    if (call.role === "voice-worker") return jobOf(call) === over.dead ? { throws: "network" } : { json: over.work?.[jobOf(call)] ?? WORK[jobOf(call)] };
    return { json: { reviews: draftsIn(call).map((d) => ({ id: d.id, ...(over.score?.(d.title) ?? { ok: true, score: 5, problem: "" }) })) } };
  };
}

async function voice(handler: (call: FakeCall) => FakeReply, transcript = BUSY) {
  const s = ai(handler);
  const run = await runVoice({ client: s.client }, note(transcript));
  if (run.outcome !== "drafts") throw new Error("expected drafts");
  return { ...s, run, of: (kind: Job) => run.drafts.filter((d) => d.kind === kind) };
}
const notesOf = (run: VoiceRun) => (run.outcome === "drafts" ? run.notes : []);

describe("a spoken note’s drafts", () => {
  it("keeps when a to-do is due, and doesn’t say its title twice", async () => {
    const { of } = await voice(voiceAi());
    expect(of("todo").map((d) => [d.title, d.text])).toEqual([
      ["Call the plumber about the back sink (tomorrow)", ""],
      ["Restock large cups", ""],
    ]);
  });

  it.each<[string, Job, unknown, RegExp]>([
    ["a reply that speaks of the owner", "reply", { items: [{ to: "Mr. Chen", text: "Hi Mr. Chen, thank you for asking about a wedding cake. The owner will confirm the price.", from: [2] }] }, /write as the shop/],
    ["a reply that skips the price", "reply", { items: [{ to: "Mr. Chen", text: "Hi Mr. Chen, thank you for asking about a wedding cake. I’ll be in touch.", from: [2] }] }, /asked about the price/],
    ["a reply of three words", "reply", { items: [{ to: "Mr. Chen", text: "Price noted, thanks.", from: [2] }] }, /too short/],
    ["a post that runs on", "post", { text: "Thank you neighbors. ".concat("We are glad you came by to see us here. ".repeat(1), "Come and say hello, bring a friend, bring your family, stay a while, enjoy the smell of bread, chat with us, and tell everyone you know about our little shop on the street where we work hard for you and yours every single time you walk in through our door."), from: [] }, /too long|never mentions|same thing/],
    ["a to-do title that is a paragraph", "todo", { items: [{ title: "Call the plumber about the back sink and then also make sure they know it leaks", detail: "", priority: "low", from: [1] }] }, /too long/],
  ])("sends back %s, then builds that part from the owner’s words and says so", async (_, job, work, why) => {
    const { calls, run, of } = await voice(voiceAi({ work: { [job]: work } }));
    expect(calls.find((c) => c.role === "voice-worker" && c.prompt.includes("Your previous reply was rejected"))?.prompt).toMatch(why);
    expect(of(job).every((d) => d.by === "rules")).toBe(true);
    expect(notesOf(run).filter((n) => n.startsWith("No AI version of the"))).toHaveLength(1);
  });

  it("says why an output is the owner’s own words when no writer finished it", async () => {
    const { run } = await voice(voiceAi({ dead: "supply" }));
    expect(notesOf(run)).toContain("The AI didn’t finish the restock and supplies in time, so that part is built straight from your words.");
  });

  it("keeps the two reasons apart when writers fail side by side", async () => {
    const { run } = await voice(voiceAi({ dead: "supply", work: { reply: { items: [{ to: "Mr. Chen", text: "Price noted, thanks.", from: [2] }] } } }));
    expect(notesOf(run).filter((n) => n.includes("built straight from your words"))).toEqual([
      "No AI version of the replies passed the checks, so that part is built straight from your words.",
      "The AI didn’t finish the restock and supplies in time, so that part is built straight from your words.",
    ]);
  });

  it("shows the reviewer’s reservation, and names what it refused", async () => {
    const { run, of } = await voice(
      voiceAi({ score: (title) => (title.startsWith("Reply") ? { ok: true, score: 4, problem: "Add which day you will call." } : title.startsWith("Post") ? { ok: false, score: 1, problem: "Too plain." } : { ok: true, score: 5, problem: "Fine." }) }),
    );
    expect(of("reply")[0]).toMatchObject({ score: 4, note: "Add which day you will call." });
    expect(of("todo")[0].note).toBeNull();
    expect(notesOf(run)).toContain("The reviewer didn’t accept the AI’s post for tomorrow, so that part is built straight from your words.");
  });

  it("asks a question that is one question, long enough to mean something", async () => {
    const ask = async (question: string) => {
      const s = ai((call) => (call.role === "voice-planner" ? { json: { clear: false, question, steps: [] } } : { throws: "network" }));
      return runVoice({ client: s.client }, note("the thing from before needs doing"));
    };
    expect(await ask("What is the thing from before that needs doing?")).toMatchObject({ outcome: "question", mode: "ai" });
    // A question that fails the checks everywhere, with keys set: an honest error, never a fixed question in its place.
    for (const poor of ["What thing exactly??? tell", "Which one is it?", `Is it ${words(40)}?`]) await expect(ask(poor)).rejects.toThrow(/no model planned/);
    expect(await runVoice({ client: null, noAiReason: "not_configured" }, note("the thing from before needs doing"))).toMatchObject({ outcome: "question", mode: "rules" });
  });
});

describe("a public post", () => {
  const said = "We sold out of sourdough by noon today. We are almost out of cups.";
  it.each([
    "Spring is in the air! Our sourdough sold out today.",
    "Our sourdough is baked fresh daily. Come see us.",
    "Sourdough sold out. We’ll be baking fresh loaves tomorrow morning.",
    "Sourdough sold out today and we are almost out of cups.",
    "Sourdough sold out today. Call (973) 555-0100 to order.",
    "Sourdough sold out today. Visit us at 12 Mill Street soon.",
  ])("claims only what the note gave it: refuses %j", (post) => expect(postProblem(post, said, PROFILE)).not.toBeNull());

  it("allows a post that sticks to the note", () => {
    expect(postProblem("Sourdough sold out today. Thank you, neighbors! Come see us tomorrow.", said, PROFILE)).toBeNull();
    expect(postProblem("We’ll be baking extra tomorrow. Back in stock soon.", "we'll be baking extra tomorrow, back in stock soon", PROFILE)).toBeNull();
  });
});

describe("drafts built from the owner’s words", () => {
  const business = { name: PROFILE.name, closedTomorrow: false };
  const build = (kind: "todo" | "reply", spoken: string) => rulesDrafts(kind, sentencesOf(maskContacts(spoken).text), business);

  it("writes to each person, about their own thing", () => {
    const replies = build("reply", "Mr. Chen asked how much a wedding cake would be. A woman called to complain her order was wrong.");
    expect(replies.map((r) => r.title)).toEqual(["Reply to Mr. Chen", "Reply to the person you mentioned"]);
    expect(replies[0].text).toContain("about a wedding cake. I’ll check the price and the details");
    expect(replies[1].text).toContain("I’m sorry about the trouble");
    for (const reply of replies) {
      expect(talkProblem(reply.text)).toBeNull();
      expect(lengthProblem(reply.text, "voiceReply")).toBeNull();
    }
  });

  it("keeps a long to-do short without losing any of it", () => {
    const [todo] = build("todo", "Mrs. Alvarez called asking about catering for her office party, her number is 973-555-0142.");
    expect(todo).toMatchObject({ title: "Mrs. Alvarez called asking about catering for her office party", text: "Her number is [phone 1]" });
    expect(build("todo", "remind me to prep extra starter tonight")[0].title).toBe("Prep extra starter tonight");
    const run = `Check ${words(30)}.`;
    expect(build("todo", run)[0].text).toContain(words(30).split(" ").at(-1));
  });

  it("states nothing the note didn’t", () => {
    const spoken = "Mr. Chen asked how much a wedding cake would be.";
    for (const draft of build("reply", spoken)) expect(factProblem(draft.text, allowedFrom({ said: spoken, profile: PROFILE, tokens: [] }))).toBeNull();
  });
});

/* ──────────────────────────────── the wait ───────────────────────────── */

describe("an answer cut off part way", () => {
  it("counts as a timeout, and isn’t waited for again when the task is one writer’s", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(new ReadableStream({ start: (c) => c.error(new DOMException("slow", "TimeoutError")) }), { status: 200 });
    }) as typeof fetch;
    const client = createAiClient(testClientOptions(fetchImpl, { keys: ALL_KEYS }).options);
    const request = { role: "radar-worker" as const, system: "s", prompt: "p", schema: z.object({}), prefer: "groq" as const, pinned: true };
    await expect(client.generateJson(request)).rejects.toMatchObject({ failures: ["groq: TIMEOUT"] });
    expect(calls).toBe(1);
  });
});
