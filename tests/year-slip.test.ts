import { describe, expect, it } from "vitest";
import { fixYearSlips } from "../server/ai/assistant";

describe("fixYearSlips: a date the model wrote with the wrong year", () => {
  const today = "2026-12-06";
  it("moves a near date in the wrong year to this year", () => {
    expect(fixYearSlips({ from_date: "2025-12-06", days: 7 }, today, "Anything on the calendar this week?")).toEqual({ from_date: "2026-12-06", days: 7 });
  });
  it("uses next year around New Year", () => {
    expect(fixYearSlips({ date: "2026-01-04" }, today, "Book a tasting January 4th").date).toBe("2027-01-04");
  });
  it("leaves correct, far-off and owner-named dates alone", () => {
    expect(fixYearSlips({ date: "2026-12-10" }, today, "Thursday").date).toBe("2026-12-10");
    expect(fixYearSlips({ date: "2027-09-15" }, today, "next September").date).toBe("2027-09-15");
    expect(fixYearSlips({ on_date: "2025-12-06" }, today, "What did we do on December 6 2025?").on_date).toBe("2025-12-06");
    expect(fixYearSlips({ note: "2025-12-06 was busy", n: 3 }, today, "x")).toEqual({ note: "2025-12-06 was busy", n: 3 });
  });
});
