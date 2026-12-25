/**
 * A fake Gemini, Groq, OpenRouter and NVIDIA for the end-to-end tests. No network, no keys, no quota.
 *
 *   Gemini: POST /gemini/v1beta/models/<model>:generateContent
 *   Others: POST /<groq|openrouter|nvidia>/v1/chat/completions
 *
 * It reads the owner's facts out of the prompt and answers as each role would:
 * planner → a plan, writer → plain copy built only from those facts, critic →
 * approval, the Owner Analytics roles → a plan and placeholder text, and the
 * Voice Inbox roles → a plan, drafts and approval, and the owner assistants (Monday Brief,
 * Quiet-Hour Fill, Neighbor Swap, Proof) → a plan, placeholder text and approval, and
 * "What customers keep saying" → a plan, tags picked by keyword with quotes copied
 * from each review, a suggestion and approval. If the
 * request asks for MOCK_REFUSE, the assistants' reviewer refuses everything, so the
 * tests can see the honest error and the retry. If the owner's "about" text contains MOCK_ALWAYS_BAD, every writer
 * answer includes an invented award, so the tests can check that the pipeline
 * refuses to publish it.
 */
import http from "node:http";

const PORT = Number(process.env.MOCK_AI_PORT ?? 4010);

function roleOf(system) {
  if (/^You plan (how to read a small local business's customer reviews|one practical fix)/.test(system)) return "themes-planner";
  if (/^You (tag customer reviews|give a second, independent reading|suggest ONE thing)/.test(system)) return "themes-worker";
  if (/^You review (tags that readers put|one suggested fix)/.test(system)) return "themes-reviewer";
  if (system.includes("Select up to three relevant businesses")) return "tool-match";
  if (system.includes("Answer the customer's practical visit question")) return "tool-visit";
  if (system.includes("Pick one listed candidate")) return "tool-partner";
  if (system.includes("Write a short headline and a friendly one-sentence intro")) return "tool-promotion";
  if (/Independently check the proposed answer|You are the (claims|partnership) reviewer/.test(system)) return "tool-reviewer";
  if (system.includes("You plan a one-page website")) return "planner";
  if (system.includes("You write website copy")) return "writer";
  if (system.includes("review website copy drafts")) return "critic";
  if (system.includes("You plan a weekly business check-up")) return "analytics-planner";
  if (system.includes("You review a weekly business check-up")) return "analytics-reviewer";
  if (/^You (plan a Monday Brief|plan how to fill|plan a neighbor swap|plan a short "did it work)/.test(system)) return "assist-planner";
  if (/^You review (a Monday Brief|an offer and a post|a short report on whether|neighbor-swap)/.test(system)) return "assist-reviewer";
  if (system.includes("A writer has stopped responding") && system.includes("steps")) return "assist-split";
  if (assistStep(system)) return "assist-worker";
  if (system.includes("You write a weekly business check-up")) return "analytics-writer";
  if (system.includes("You draft a short")) return "draft";
  if (system.includes("You plan how to turn a shop owner's spoken note")) return "voice-planner";
  if (system.includes("You draft for the owner of a small local shop from a note they spoke")) return "voice-worker";
  if (system.includes("You review drafts made from a shop owner's spoken note")) return "voice-reviewer";
  if (system.includes("You sort the messages a small local shop received")) return "radar-planner";
  if (system.includes("A writer has stopped responding")) return "radar-split";
  if (system.includes("to ONE message they received")) return "radar-worker";
  if (system.includes("You review replies drafted to messages")) return "radar-reviewer";
  return "other";
}

/** The owner assistants: which step a worker call is for. */
function assistStep(system) {
  const steps = [
    ["what went well", "wins"],
    ["slipped or needs an eye", "watch"],
    ["short things to do this week", "actions"],
    ["ONE opening line", "opener"],
    ["Your step: the offer", "offer"],
    ["a short post (12 to 60 words)", "post"],
    ["choose one to three businesses", "pick"],
    ["a short, friendly note", "pitch"],
    ["lines on what happened", "story"],
    ["lines on what to do next", "next"],
  ];
  return steps.find(([phrase]) => system.includes(phrase))?.[1] ?? null;
}

const tagged = (prompt, tag) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? "";

function assistIds(prompt) {
  const facts = tagged(prompt, "facts");
  if (facts) return JSON.parse(facts).map((f) => f.id);
  const figures = tagged(prompt, "figures");
  return figures ? JSON.parse(figures).figures.map((f) => f.id) : [];
}

function assistPlan(system) {
  const kinds = /Step kinds you may use: ([^.]+)\./.exec(system)[1].split(", ");
  return { steps: kinds.map((kind, i) => ({ id: `s${i + 1}`, kind, focus: `focus on ${kind}`, dependsOn: [] })) };
}

function assistWork(system, prompt) {
  const ids = assistIds(prompt);
  const first = (...wanted) => wanted.find((id) => ids.includes(id)) ?? ids[0];
  const business = tagged(prompt, "business").split(" (")[0].trim();
  switch (assistStep(system)) {
    case "wins":
      return { lines: [`Visits came to {${first("visits_week")}} this week.`] };
    case "watch":
      return { lines: [`Keep an eye on {${first("quiet_window", "slow_day")}}.`] };
    case "actions":
      return { lines: [`Plan something for {${first("quiet_window", "slow_day")}}.`, "Reply to every new review this week."] };
    case "opener":
      return { lines: [`A steady week at ${business}, with {${first("visits_week")}} visits.`] };
    case "offer":
      return { title: "Quiet-time treat", description: "Come in {quiet_window} and get 10% off your order." };
    case "post":
      return { text: "Our quietest time is {quiet_window}, so we made it worth the trip: 10% off your order. See you soon." };
    case "pick":
      return { picks: [...tagged(prompt, "neighbors").matchAll(/^(n\d+):/gm)].slice(0, 2).map((m) => ({ id: m[1], reason: "Their customers often want what we sell, and we don't compete." })) };
    case "pitch":
      return {
        pitches: [...tagged(prompt, "inputs").matchAll(/^(n\d+) /gm)].map((m) => ({
          id: m[1],
          text: `Hello neighbor! We're ${business}, just down the road. We think our customers would enjoy what you do, and yours might like us too. Would you like to display each other's flyers by the counter? ${business}`,
        })),
      };
    case "story":
      return { lines: ["It was seen {promo_views} times and used {promo_redemptions} times.", `Visits went from {${first("visits_before", "promo_views")}} to {${first("visits_during", "promo_redemptions")}} while it ran.`] };
    case "next":
      return { lines: ["Keep it running for now and check again before it ends."] };
    default:
      return {};
  }
}

const THEME_WORDS = {
  wait_time: /\b(wait|waited|waits|line|queue)\b/i,
  parking: /\bparking\b/i,
  price: /\b(price|prices|expensive)\b/i,
  availability: /\b(sold out|not much left)\b/i,
  staff_friendliness: /\b(friendly|staff|team|kind)\b/i,
  quality: /\b(fresh|delicious|best|quality|excellent)\b/i,
  cleanliness: /\b(clean|spotless)\b/i,
};

function themesWork(system, prompt) {
  if (system.startsWith("You suggest ONE thing")) return { suggestion: "Try an order-ahead option so customers can skip the line at busy moments." };
  const themes = [...tagged(prompt, "themes").matchAll(/^([a-z_]+):/gm)].map((m) => m[1]);
  return {
    reviews: JSON.parse(tagged(prompt, "reviews")).map((r) => {
      const tags = [];
      for (const sentence of r.text.split(/(?<=[.!?])\s+/)) {
        const gripe = r.stars <= 3 || /\b(long|slow|hassle|expensive|sold out|waited)\b/i.test(sentence);
        for (const theme of themes) {
          if (THEME_WORDS[theme]?.test(sentence) && !tags.some((t) => t.theme === theme)) tags.push({ theme, sentiment: gripe ? "complaint" : "praise", quote: sentence.replace(/[.!?]+$/, "") });
        }
      }
      return { id: r.id, tags: tags.slice(0, 3) };
    }),
  };
}

function assistReview(prompt) {
  const refuse = prompt.includes("MOCK_REFUSE");
  return { reviews: [...prompt.matchAll(/<output id="(s\d+)"/g)].map((m) => ({ id: m[1], ok: !refuse, score: refuse ? 2 : 5, problem: refuse ? "not good enough" : "" })) };
}

function assistSplit(prompt) {
  const writers = /Writers still working: (.*)/.exec(prompt)[1].split(", ");
  const ids = /Unfinished steps: (.*)/.exec(prompt)[1].split(", ");
  return { assignments: writers.map((writer, w) => ({ writer, ids: ids.filter((_, i) => i % writers.length === w) })) };
}

function factsFrom(prompt) {
  const m = /<facts>\n([\s\S]*?)\n<\/facts>/.exec(prompt);
  return m ? JSON.parse(m[1]) : {};
}

function copyFor(facts) {
  const bad = (facts.about ?? "").includes("MOCK_ALWAYS_BAD");
  const town = facts.town ? ` in ${facts.town}` : "";
  return {
    heroHeadline: `${facts.businessName}${town}`,
    heroSubheadline: bad ? "Our award-winning team is the best in the county." : "See what we offer, when we are open, and how to reach us.",
    aboutTitle: `About ${facts.businessName}`,
    aboutParagraphs: facts.about ? [facts.about] : [],
    servicesIntro: "Here is what we offer.",
    serviceBlurbs: (facts.services ?? []).filter((s) => s.description).map((s) => ({ index: s.index, blurb: s.description })),
    ctaLabel: "Get in touch",
    metaDescription: `${facts.businessName}${town}, NJ. Services, hours and contact details.`,
  };
}

/** Owner Analytics: a plan that points at real fact ids, and sentences that only use placeholders. */
function analyticsPlan(prompt) {
  const allowed = /Allowed actions: ([^.]+)\./.exec(prompt)[1].split(", ");
  const wanted = Number(/Give (\d) recommendations/.exec(prompt)[1]);
  const ids = factsFrom(prompt).map((f) => f.id);
  const about = { create_promotion: "quiet_window", draft_review_reply: "rating", draft_post: "busy_window", connect_data: "missing_sources" };
  return {
    headline: { factIds: ["slow_day"], angle: "the quiet day" },
    insights: allowed.slice(0, wanted).map((action) => ({ action, goal: "help", factIds: [ids.includes(about[action]) ? about[action] : ids[0]] })),
    summaries: ["traffic", "reviews"],
  };
}

function analyticsCopy(prompt) {
  const plan = JSON.parse(/<plan>\n([\s\S]*?)\n<\/plan>/.exec(prompt)[1]);
  const titles = { create_promotion: "Warm up your quiet time", draft_review_reply: "Reply to a recent review", draft_post: "Share some good news", connect_data: "Fill in the gaps" };
  const ids = factsFrom(prompt).map((f) => f.id);
  return {
    headline: ids.includes("slow_day") ? "{slow_day} is your quiet one." : `Take a look at {${ids[0]}}.`,
    insights: plan.insights.map((i) => ({ title: titles[i.action], text: `Worth a look: {${i.factIds[0]}}.` })),
    summaries: { traffic: "Busiest: {busy_window}.", reviews: "Rated {rating}." },
  };
}

/** Voice Inbox: the baker's demo note gets its four outputs; anything else gets a plain list. */
function voicePlan(prompt) {
  if (prompt.includes("You may ask a question: yes") && prompt.includes("thing from before")) {
    return { clear: false, question: "Is this about stock, a customer or something to do?", steps: [] };
  }
  return { clear: true, question: "", steps: [{ kind: "todo", from: [1] }, { kind: "post", from: [1] }] };
}

function voiceWork(system, prompt) {
  const baker = /sourdough/i.test(prompt);
  const name = JSON.parse(/<profile>\n([\s\S]*?)\n<\/profile>/.exec(prompt)[1]).name;
  if (system.includes("the to-do list")) {
    return baker
      ? {
          items: [
            { title: "Call Mrs. Alvarez about catering", detail: "Her number is [phone 1].", priority: "high", from: [2] },
            { title: "Order more flour from the supplier", detail: "", priority: "medium", from: [3] },
            { title: "Prep extra starter tonight", detail: "", priority: "medium", from: [4] },
          ],
        }
      : { items: [{ title: "Follow up on your note", detail: "", priority: "medium", from: [1] }] };
  }
  if (system.includes("restock and supply notes")) {
    return baker ? { items: [{ item: "Sourdough", note: "Sold out by noon today.", from: [1] }, { item: "Flour", note: "Order more from the supplier tomorrow.", from: [3] }] } : { items: [] };
  }
  if (system.includes("a draft reply")) {
    return baker
      ? { items: [{ to: "Mrs. Alvarez", text: `Hi Mrs. Alvarez,\n\nThank you for asking about catering for your office party. I’ll confirm the details and get back to you.\n\n${name}`, from: [2] }] }
      : { items: [] };
  }
  return { text: baker ? "Sourdough sold out today. Thank you, neighbors! Come see us tomorrow." : "Thanks for stopping by. Come see us tomorrow.", from: [1] };
}

function voiceReview(prompt) {
  const drafts = JSON.parse(/<drafts>\n([\s\S]*?)\n<\/drafts>/.exec(prompt)[1]);
  return { reviews: drafts.map((d) => ({ id: d.id, ok: true, score: 5, problem: "" })) };
}

/** Reply Radar: sorts by the obvious words, and drafts a reply that promises nothing. */
const blocks = (prompt, tag) => [...prompt.matchAll(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, "g"))].map((m) => m[1]);
const messagesIn = (prompt) => blocks(prompt, "message").map((b) => ({ id: /^id: (m\d+)/.exec(b)[1], from: /\nfrom: (.*)/.exec(b)[1], text: b }));

function radarPlan(prompt) {
  const kind = (t) => (/first page of google/i.test(t) ? "spam" : /wrong|disappointed/i.test(t) ? "complaint" : /cater/i.test(t) ? "lead" : /book/i.test(t) ? "booking" : "question");
  return { messages: messagesIn(prompt).map((m) => ({ id: m.id, kind: kind(m.text), urgency: /next|today/i.test(m.text) ? "soon" : "whenever", size: /cater/i.test(m.text) ? "large" : "small", focus: "answer them" })) };
}

function radarDraft(prompt) {
  const [message] = messagesIn(prompt);
  const name = JSON.parse(blocks(prompt, "profile")[0]).name;
  const hello = message.from === "not given" ? "there" : message.from;
  // A real writer names what was asked; replies that don't are sent back.
  const subject = /\b(cater\w*|haircut|bread|cakes?|gift cards?|orders?|parking|table|lunch)\b/i.exec(message.text)?.[0].toLowerCase();
  const body = /wrong|disappointed/i.test(message.text)
    ? "I’m sorry about this, and thank you for telling me. I’ll look into what happened and what you’ve asked for, then get back to you."
    : `Thank you for thinking of us. I’ll check the price, the date and your request${subject ? ` about the ${subject}` : ""}, then get back to you.`;
  return { reply: `Hi ${hello},\n\n${body}\n\n${name}` };
}

function radarSplit(prompt) {
  const writers = /Writers still working: (.*)/.exec(prompt)[1].split(", ");
  const ids = /Unfinished drafts: (.*)/.exec(prompt)[1].split(", ");
  return { assignments: writers.map((writer, w) => ({ writer, ids: ids.filter((_, i) => i % writers.length === w) })) };
}

const radarReview = (prompt) => ({ reviews: blocks(prompt, "drafts").map((b) => ({ id: /id: (m\d+)/.exec(b)[1], ok: true, score: 5, problem: "" })) });

/** The shopper and business tools: answers built only from the records in the request. */
function toolAnswer(role, prompt) {
  if (role === "tool-reviewer") return { approved: true };
  const data = JSON.parse(prompt);
  if (role === "tool-match") {
    const [first] = data.listings;
    return { matches: [{ businessId: first.id, note: `${first.name} lists an address you can visit.`, factIds: [first.facts[0].id] }], gap: null };
  }
  if (role === "tool-visit") {
    const [listing] = data.listings;
    return { status: "supported", answer: `The listing for ${listing.name} gives these details.`, factIds: [listing.facts[0].id], followUp: null };
  }
  if (role === "tool-partner") return { candidateId: data.candidates[0].id, idea: "Try a shared weekday afternoon that sends visitors both ways.", pitch: "Would you be interested in trying a shared weekday afternoon together?" };
  return { headline: "A little weekday treat", intro: "Stop in and enjoy a quiet moment with us." };
}

function answer(system, prompt) {
  const role = roleOf(system);
  if (role.startsWith("tool-")) return toolAnswer(role, prompt);
  if (role === "planner") return { angle: "Lead with what is offered", tone: "plain", sections: ["about", "services", "hours", "contact"], emphasis: [] };
  if (role === "writer") return copyFor(factsFrom(prompt));
  if (role === "critic") return { pass: true, best: 0, reasons: ["Accurate and plain."], fixes: [] };
  if (role === "analytics-planner") return analyticsPlan(prompt);
  if (role === "analytics-writer") return analyticsCopy(prompt);
  if (role === "analytics-reviewer") return { ok: true, score: 5, problem: "" };
  if (role === "themes-planner") return assistPlan(system);
  if (role === "themes-worker") return themesWork(system, prompt);
  if (role === "themes-reviewer") return assistReview(prompt);
  if (role === "assist-planner") return assistPlan(system);
  if (role === "assist-worker") return assistWork(system, prompt);
  if (role === "assist-reviewer") return assistReview(prompt);
  if (role === "assist-split") return assistSplit(prompt);
  if (role === "draft") return { text: "Thank you for stopping by and telling us what you thought. We hope to see you again soon." };
  if (role === "voice-planner") return voicePlan(prompt);
  if (role === "voice-worker") return voiceWork(system, prompt);
  if (role === "voice-reviewer") return voiceReview(prompt);
  if (role === "radar-planner") return radarPlan(prompt);
  if (role === "radar-split") return radarSplit(prompt);
  if (role === "radar-worker") return radarDraft(prompt);
  if (role === "radar-reviewer") return radarReview(prompt);
  return {};
}

/**
 * Amicable's own chat: OpenAI-style tool calling, sometimes streamed. "take a note …" calls the
 * take_note tool with the rest of the sentence; once a tool has answered, a short reply follows;
 * anything else gets a plain sentence.
 */
function amicableTurn(data) {
  const messages = data.messages ?? [];
  const last = messages[messages.length - 1] ?? {};
  const text = (m) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p.text ?? "").join(" "));
  const tools = new Set((data.tools ?? []).map((t) => t.function?.name));
  if (last.role === "tool") {
    const result = text(last);
    if (/"saved":\s*true/.test(result)) return { content: "Done. It's in your Voice Inbox to approve." };
    return { content: /^ERROR|"ok":\s*false/.test(result) ? `That didn't work: ${result.slice(0, 200)}` : "Done. That's taken care of." };
  }
  const said = text(last);
  const note = /take a note[,:]?\s*(.+)/i.exec(said);
  if (note && tools.has("take_note")) return { call: { name: "take_note", arguments: JSON.stringify({ note: note[1] }) } };
  return { content: "Here's where things stand: your tasks and orders are on the Overview." };
}

function sendAmicable(res, data) {
  const turn = amicableTurn(data);
  const usage = { prompt_tokens: 100, completion_tokens: 20 };
  const message = turn.call
    ? { content: null, tool_calls: [{ id: "call_mock_1", type: "function", function: turn.call }] }
    : { content: turn.content };
  if (!data.stream) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ choices: [{ message, finish_reason: turn.call ? "tool_calls" : "stop" }], usage }));
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`);
  if (turn.call) chunk({ tool_calls: [{ index: 0, id: "call_mock_1", function: turn.call }] });
  else for (const word of turn.content.split(/(?<= )/)) chunk({ content: word });
  chunk({}, turn.call ? "tool_calls" : "stop");
  res.write(`data: ${JSON.stringify({ choices: [], usage })}\n\n`);
  res.end("data: [DONE]\n\n");
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (status, json) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    };
    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
    try {
      const data = JSON.parse(body || "{}");
      if (req.url?.startsWith("/gemini/") && req.url.includes(":generateContent")) {
        const system = data.systemInstruction?.parts?.[0]?.text ?? "";
        const prompt = data.contents?.[0]?.parts?.[0]?.text ?? "";
        const text = JSON.stringify(answer(system, prompt));
        return send(200, { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: Math.ceil((system.length + prompt.length) / 4), candidatesTokenCount: Math.ceil(text.length / 4) } });
      }
      const system = data.messages?.find((m) => m.role === "system")?.content ?? "";
      const chat = /^\/(groq|openrouter|nvidia)\/v1\/chat\/completions$/.test(req.url ?? "") || req.url === "/gemini/v1beta/openai/chat/completions";
      if (chat && (data.tools?.length || /^You are Amicable/.test(String(system)))) return sendAmicable(res, data);
      if (/^\/(groq|openrouter|nvidia)\/v1\/chat\/completions$/.test(req.url ?? "")) {
        const system = data.messages?.find((m) => m.role === "system")?.content ?? "";
        const prompt = data.messages?.find((m) => m.role === "user")?.content ?? "";
        const text = JSON.stringify(answer(system, prompt));
        return send(200, { choices: [{ message: { content: text }, finish_reason: "stop" }], usage: { prompt_tokens: Math.ceil((system.length + prompt.length) / 4), completion_tokens: Math.ceil(text.length / 4) } });
      }
      return send(404, { error: { message: "unknown route" } });
    } catch {
      return send(400, { error: { message: "bad request" } });
    }
  });
});

server.listen(PORT, "127.0.0.1", () => console.log(`[mock-ai] listening on ${PORT}`));
