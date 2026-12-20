import { describe, expect, it } from "vitest";

import {
  emptyForm,
  factsToForm,
  formToFactsInput,
  parseAddress,
  parseHoursLines,
  prefillFromPlace,
  to24h,
  validateForm,
} from "@/lib/sites/prefill";

describe("reading the listing", () => {
  it("converts clock times", () => {
    expect(to24h("9:00 AM")).toBe("09:00");
    expect(to24h("12:00 AM")).toBe("00:00");
    expect(to24h("12:30 PM")).toBe("12:30");
    expect(to24h("5 pm")).toBe("17:00");
    expect(to24h("noon")).toBeNull();
  });

  it("reads weekday lines and leaves anything unclear for the owner", () => {
    const hours = parseHoursLines([
      "Monday: 9:00 AM – 5:00 PM",
      "Tuesday: Closed",
      "Wednesday: 11:00 AM – 2:00 PM, 5:00 PM – 9:00 PM",
      "Thursday: Open 24 hours",
      "Friday: 10 AM - 4 PM",
      "Funday: 1:00 AM – 2:00 AM",
    ]);
    expect(hours.mon).toEqual({ mode: "open", open: "09:00", close: "17:00" });
    expect(hours.tue.mode).toBe("closed");
    expect(hours.wed.mode).toBe("unset"); // split shifts are not guessed
    expect(hours.thu.mode).toBe("unset");
    expect(hours.fri).toEqual({ mode: "open", open: "10:00", close: "16:00" });
    expect(hours.sat.mode).toBe("unset");
  });

  it("splits an address", () => {
    expect(parseAddress("12 Main St, Millburn, NJ 07041")).toEqual({ street: "12 Main St", town: "Millburn", zip: "07041" });
    expect(parseAddress("Millburn, NJ")).toEqual({ street: "", town: "Millburn", zip: "" });
    // Google-style addresses end with the country.
    expect(parseAddress("315 E Northfield Rd, Livingston, NJ 07039, USA")).toEqual({ street: "315 E Northfield Rd", town: "Livingston", zip: "07039" });
    expect(parseAddress("12345 Main St, Newark, NJ 07102-1234, United States")).toEqual({ street: "12345 Main St", town: "Newark", zip: "07102" });
    expect(parseAddress("12 Main St, Millburn, New Jersey 07041")).toEqual({ street: "12 Main St", town: "Millburn", zip: "07041" });
    expect(parseAddress(null)).toEqual({ street: "", town: "", zip: "" });
  });

  it("prefills the form from a listing", () => {
    const form = prefillFromPlace({
      name: "Joe's Pizza",
      categoryId: "restaurants",
      phone: "+1 973-555-0142",
      fullAddress: "12 Main St, Millburn, NJ 07041",
      hours: ["Monday: 9:00 AM – 5:00 PM"],
    });
    expect(form).toMatchObject({ businessName: "Joe's Pizza", category: "restaurant", phone: "(973) 555-0142", street: "12 Main St", town: "Millburn", zip: "07041" });
    expect(form.hours.mon.mode).toBe("open");
    expect(prefillFromPlace({ name: "x", categoryId: "salons", phone: null, fullAddress: "" }).category).toBe("salon");
    expect(prefillFromPlace({ name: "x", categoryId: "doctors", phone: null, fullAddress: "" }).category).toBe("medical");
  });
});

describe("the form", () => {
  const filled = () => ({
    ...emptyForm(),
    businessName: "Joe's Pizza",
    category: "restaurant" as const,
    phone: "(973) 555-0142",
    street: "12 Main St",
    town: "Millburn",
    zip: "07041",
    services: [{ name: "Plain slice", price: "$3.50", description: "" }],
  });

  it("validates a complete form and produces the strict facts", () => {
    const result = validateForm(filled());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.facts.address).toEqual({ street: "12 Main St", town: "Millburn", state: "NJ", zip: "07041" });
      expect(result.facts.services).toEqual([{ name: "Plain slice", price: "$3.50" }]);
      expect(result.facts.hours).toBeUndefined();
    }
  });

  it("drops blank optional fields and untouched services rows", () => {
    const input = formToFactsInput({ ...filled(), tagline: "  ", email: "", services: [...filled().services, { name: "", price: "", description: "" }] }) as Record<string, unknown>;
    expect(input.tagline).toBeUndefined();
    expect(input.email).toBeUndefined();
    expect((input.services as unknown[]).length).toBe(1);
  });

  it("reports errors by field, in plain words", () => {
    const result = validateForm({ ...filled(), businessName: "", phone: "12345", zip: "7041", services: [{ name: "A", price: "free", description: "" }] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors)).toEqual(expect.arrayContaining(["businessName", "phone", "address.zip", "services.0.price"]));
      expect(result.errors.phone).toMatch(/10-digit/);
    }
  });

  it("includes only the days the owner set", () => {
    const form = filled();
    form.hours.mon = { mode: "open", open: "09:00", close: "17:00" };
    form.hours.sun = { mode: "closed", open: "09:00", close: "17:00" };
    const result = validateForm(form);
    expect(result.ok && result.facts.hours).toEqual([
      { day: "mon", open: "09:00", close: "17:00" },
      { day: "sun", closed: true },
    ]);
  });

  it("round-trips facts through the form", () => {
    const first = validateForm({ ...filled(), about: "A pizzeria.", established: "1999", accentColor: "#112233" });
    expect(first.ok).toBe(true);
    if (first.ok) {
      const second = validateForm(factsToForm(first.facts));
      expect(second.ok && second.facts).toEqual(first.facts);
    }
  });
});
