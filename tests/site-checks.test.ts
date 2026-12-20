import { describe, expect, it } from "vitest";

import { sanitizeBody } from "@/lib/server/sites/sanitize";
import { buildPage } from "@/lib/server/sites/build";
import { checkSite, findInventedClaims, hasErrors } from "@/lib/sites/checks";
import { contrastRatio, fitAccent } from "@/lib/sites/color";
import { displayPhone, displayTime, orderedHours } from "@/lib/sites/format";
import { TEMPLATES } from "@/lib/sites/templates";
import { facts, FACTS_BY_CATEGORY, goodCopy } from "./helpers/site-fixtures";

const ID = "demo-biz-1";
const page = (f = facts(), c = goodCopy(f)) => buildPage({ businessId: ID, facts: f, copy: c, indexable: true });
const codes = (html: string, f = facts(), c = goodCopy(f)) => checkSite(html, f, c).filter((i) => i.severity === "error").map((i) => i.code);

describe("a correct page", () => {
  for (const [category, f] of Object.entries(FACTS_BY_CATEGORY)) {
    it(`passes every check: ${category}`, () => {
      const built = page(f);
      const errors = built.issues.filter((i) => i.severity === "error");
      expect(errors, JSON.stringify(errors, null, 1)).toEqual([]);
    });
  }

  it("shows the owner's facts exactly", () => {
    const { html } = page();
    expect(html).toContain("<title>Joe&#39;s Pizza | Millburn, NJ</title>");
    expect(html).toContain("(973) 555-0142");
    expect(html).toContain('href="tel:+19735550142"');
    expect(html).toContain("12 Main Street, Millburn, NJ 07041");
    expect(html).toContain("$3.50");
    expect(html).toContain("Monday");
    expect(html).toContain("11:00 AM – 9:00 PM");
    expect(html).toContain("Closed");
    // Tuesday–Friday gaps are omitted, not guessed.
    expect(html).not.toContain("Wednesday");
  });

  it("omits sections for facts that were not given", () => {
    const f = facts({ hours: undefined, photos: [], services: [], phone: undefined, email: undefined, address: undefined, facebookUrl: undefined });
    const built = page(f);
    expect(built.sections).toEqual(["about"]);
    expect(built.html).not.toContain('id="hours"');
    expect(built.html).not.toContain('id="contact"');
    expect(built.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("escapes hostile owner text instead of running it", () => {
    const f = facts({ businessName: `<script>alert(1)</script> & "Co"`, about: `<img src=x onerror=alert(1)>` });
    const built = page(f);
    expect(built.html).not.toContain("<script>alert");
    expect(built.html).not.toMatch(/<img[^>]*onerror/);
    expect(built.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(built.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("is noindex unless asked to be indexable", () => {
    expect(page().html).toContain('content="index,follow"');
    const f = facts();
    const draft = buildPage({ businessId: ID, facts: f, copy: goodCopy(f), indexable: false });
    expect(draft.html).toContain('content="noindex,nofollow"');
  });

  it("adds the emergency notice on medical pages only", () => {
    expect(page(FACTS_BY_CATEGORY.medical).html).toContain("In an emergency, call 911.");
    expect(page(FACTS_BY_CATEGORY.retail).html).not.toContain("911");
  });
});

describe("a business named like a street", () => {
  const f = facts({ businessName: "Juniper Lane Café" });
  const { html } = page(f);

  it("isn't read as an address when a phone number or ZIP comes just before the name", () => {
    const touching = html.replace("</main>", "<p>(973) 555-0142 Juniper Lane Café</p><p>NJ 07041 Juniper Lane Café</p></main>");
    expect(checkSite(touching, f, goodCopy(f)).filter((i) => i.code === "unknown-address")).toEqual([]);
  });

  it("still catches a made-up address beside it", () => {
    const fake = html.replace("</main>", "<p>Also at 99 Juniper Lane</p></main>");
    expect(checkSite(fake, f, goodCopy(f)).map((i) => i.code)).toContain("unknown-address");
  });
});

describe("deliberately fake facts are caught", () => {
  const { html: good } = page();

  it("the untouched page has no errors (control)", () => {
    expect(codes(good)).toEqual([]);
  });

  it.each([
    ["wrong phone number", good.replaceAll("(973) 555-0142", "(973) 555-0199"), "phone-missing"],
    ["an extra phone number", good.replace("</main>", "<p>Call (212) 555-0100</p></main>"), "unknown-phone"],
    ["a wrong tel: link", good.replace("tel:+19735550142", "tel:+12125550100"), "phone-link"],
    ["a wrong price", good.replace("$3.50", "$2.50"), "price-mismatch"],
    ["an invented price", good.replace("</main>", "<p>Lunch special $9.99</p></main>"), "unknown-price"],
    ["a renamed service", good.replace("Whole pie", "Giant pie"), "service-missing"],
    ["an extra service", good.replace("</ul>\n</div></section>\n<section class=\"block\" id=\"gallery\"", "<li><h3>Caviar</h3></li></ul>\n</div></section>\n<section class=\"block\" id=\"gallery\""), "services-count"],
    ["a wrong address", good.replace("12 Main Street", "99 Broadway Avenue"), "address-missing"],
    ["a second street address", good.replace("</main>", "<p>Also at 99 Broadway Avenue</p></main>"), "unknown-address"],
    ["wrong opening hours", good.replace("11:00 AM – 9:00 PM", "9:00 AM – 9:00 PM"), "hours-mismatch"],
    ["an invented time", good.replace("</main>", "<p>Open daily 8 AM</p></main>"), "unknown-time"],
    ["an invented year", good.replace("</main>", "<p>Serving Millburn since 1985</p></main>"), "unknown-year"],
    ["an invented tenure", good.replace("</main>", "<p>Over 25 years of pizza</p></main>"), "unknown-years"],
    ["an unknown email", good.replace("</main>", "<p>sales@other.example</p></main>"), "unknown-email"],
    ["the wrong business name", good.replaceAll("Joe&#39;s Pizza", "Tony&#39;s Pizza"), "name-title"],
  ])("%s", (_label, html, code) => {
    expect(codes(html)).toContain(code);
  });

  it("catches a row removed from the hours table", () => {
    const html = good.replace(/<tr><th scope="row">Tuesday<\/th>.*?<\/tr>\n?/, "");
    expect(codes(html)).toEqual(expect.arrayContaining(["hours-mismatch", "hours-extra"]));
  });
});

describe("deliberately fake claims in the copy are caught", () => {
  const f = facts();
  const bad = (text: string) => findInventedClaims(goodCopy(f, { heroSubheadline: text }), f).map((i) => i.code);

  it.each([
    ["award-winning pizza", "claim-award"],
    ["Voted best pizza in Essex County", "claim-award"],
    ["Loved by customers: five-star reviews", "claim-review"],
    ["The best pizza in town", "claim-superlative"],
    ["Our number one seller", "claim-superlative"],
    ["Licensed and insured", "claim-credential"],
    ["100% satisfaction guaranteed", "claim-credential"],
    ["A family-owned shop", "claim-ownership"],
    ["Serving Millburn for decades", "claim-experience"],
    ["Free delivery on every order", "claim-promo"],
    ["Fresh dough made daily", "claim-quality"],
    ["Fast, friendly service", "claim-speed"],
    ["Open since 1999", "claim-experience"],
    ["Rated 4.9 by neighbors", "claim-review"],
    ["Over 5000 pies served", "unknown-number"],
  ])("%s", (text, code) => {
    expect(bad(text)).toContain(code);
  });

  it("flags health claims on medical pages only", () => {
    const med = FACTS_BY_CATEGORY.medical;
    const medicalCopy = goodCopy(med, { heroSubheadline: "We relieve pain and prevent decay." });
    expect(findInventedClaims(medicalCopy, med).map((i) => i.code)).toContain("claim-health");
    const shop = FACTS_BY_CATEGORY.retail;
    expect(findInventedClaims(goodCopy(shop, { heroSubheadline: "Candles that relieve stress." }), shop).map((i) => i.code)).not.toContain("claim-health");
  });

  it("allows a claim the owner made in their own words", () => {
    const own = facts({ about: "We are a family-owned shop and our crust is award-winning." });
    const copy = goodCopy(own, { heroSubheadline: "A family-owned shop with an award-winning crust." });
    expect(findInventedClaims(copy, own)).toEqual([]);
  });

  it("an invented claim fails the whole page check, not just the copy check", () => {
    const f2 = facts();
    const c = goodCopy(f2, { aboutParagraphs: ["Our award-winning pies are fresh every day."] });
    const built = buildPage({ businessId: ID, facts: f2, copy: c, indexable: true });
    expect(hasErrors(built.issues)).toBe(true);
    expect(built.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["claim-award", "claim-quality"]));
  });
});

describe("HTML, accessibility, links and blocking", () => {
  const { html: good } = page();

  it.each([
    ["a script tag", good.replace("</main>", "<script>alert(1)</script></main>"), "banned-tag"],
    ["an inline event handler", good.replace('<a class="skip"', '<a onclick="x()" class="skip"'), "inline-handler"],
    ["a javascript: URL", good.replace("</main>", '<a href="javascript:alert(1)">go</a></main>'), "unsafe-url"],
    ["a data: image", good.replace(/src="\/b\/assets[^"]*"/, 'src="data:image/png;base64,AAAA"'), "unsafe-url"],
    ["an iframe", good.replace("</main>", '<iframe src="https://evil.example"></iframe></main>'), "banned-tag"],
    ["a form", good.replace("</main>", '<form action="https://evil.example"></form></main>'), "banned-tag"],
    ["an inline style attribute", good.replace('<a class="skip"', '<a style="color:red" class="skip"'), "inline-style"],
    ["an external stylesheet import", good.replace("<style>", "<style>@import url(https://evil.example/x.css);"), "unsafe-css"],
    ["a meta refresh", good.replace("<title>", '<meta http-equiv="refresh" content="0;url=https://evil.example"><title>'), "meta-http-equiv"],
    ["a broken anchor", good.replace('href="#about"', 'href="#nowhere"'), "broken-anchor"],
    ["a link to an unknown site", good.replace("</main>", '<a href="https://evil.example/x">Visit</a></main>'), "unknown-link"],
    ["an empty link", good.replace("</main>", '<a href="">x</a></main>'), "empty-link"],
    ["a new tab without noopener", good.replace('rel="noopener noreferrer"', 'rel="nofollow"'), "noopener"],
    ["an image with no alt text", good.replace(' alt="A pizza on a counter"', ""), "img-alt"],
    ["an image from outside the owner's uploads", good.replace(/src="\/b\/assets[^"]*"/, 'src="https://evil.example/x.png"'), "img-source"],
    ["a second h1", good.replace("</main>", "<h1>Again</h1></main>"), "h1-count"],
    ["a skipped heading level", good.replace('<h3><span>Plain slice', '<h5><span>Plain slice'), "heading-order"],
    ["a duplicate id", good.replace('id="hours"', 'id="about"'), "duplicate-id"],
    ["a missing lang", good.replace('<html lang="en">', "<html>"), "lang"],
    ["a missing doctype", good.replace("<!doctype html>", ""), "doctype"],
    ["zoom blocked", good.replace("initial-scale=1", "initial-scale=1, user-scalable=no"), "zoom-blocked"],
    ["an unclosed tag", good.replace("</main>", "<div><p>oops</main>"), "unbalanced-tags"],
    ["a missing skip link", good.replace('<a class="skip" href="#main">Skip to main content</a>', ""), "skip-link"],
  ])("%s", (_label, html, code) => {
    expect(codes(html)).toContain(code);
  });

  it("catches low colour contrast from the page's own CSS", () => {
    const html = good.replace(/--accent:#[0-9a-f]{6}/i, "--accent:#ffd0c0");
    expect(codes(html)).toContain("contrast");
  });

  it("every category palette meets WCAG AA", () => {
    for (const t of Object.values(TEMPLATES)) {
      const p = t.palette;
      expect(contrastRatio(p.text, p.bg), `${t.id} text`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.muted, p.bg), `${t.id} muted`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.accent, p.bg), `${t.id} accent`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("adjusts an owner's low-contrast brand colour instead of publishing it", () => {
    const f = facts({ accentColor: "#ffd0c0" });
    const built = page(f);
    expect(built.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(built.html).not.toContain("--accent:#ffd0c0");
    expect(contrastRatio(fitAccent("#ffd0c0", "#fffaf5"), "#fffaf5")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("sanitizer", () => {
  it("strips scripts, handlers, javascript: links and styles", () => {
    const dirty =
      '<p class="x" style="color:red" onclick="a()">hi</p><script>alert(1)</script><img src="x" onerror="alert(1)" alt="a"><a href="javascript:alert(1)">y</a><iframe src="https://e.example"></iframe><a href="https://ok.example" target="_blank">z</a>';
    const clean = sanitizeBody(dirty);
    expect(clean).not.toMatch(/script|onclick|onerror|javascript:|iframe|style=/i);
    expect(clean).toContain("hi");
    expect(clean).toContain('rel="noopener noreferrer"');
  });

  it("leaves the renderer's own markup unchanged in meaning", () => {
    const built = page();
    expect(built.issues.map((i) => i.code)).not.toContain("sanitizer-removed-content");
  });
});

describe("formatting helpers", () => {
  it("formats phones, times and hours", () => {
    expect(displayPhone("1-973-555-0142")).toBe("(973) 555-0142");
    expect(displayTime("00:30")).toBe("12:30 AM");
    expect(displayTime("12:00")).toBe("12:00 PM");
    expect(displayTime("17:05")).toBe("5:05 PM");
    expect(orderedHours(facts().hours).map((h) => h.label)).toEqual(["Monday", "Tuesday", "Saturday", "Sunday"]);
  });
});
