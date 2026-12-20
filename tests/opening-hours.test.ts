import { describe, expect, it } from "vitest";

import { openStateAt, parseOpeningHours, weekdayLines } from "@/lib/opening-hours";

/** 2026-11-30 is a Monday; New Jersey is UTC-5 then. */
const nj = (day: number, time: string) => new Date(`2026-${day === 0 ? "11-30" : `12-0${day}`}T${time}:00-05:00`);
const iso = (day: number, time: string) => nj(day, time).toISOString();

describe("parseOpeningHours", () => {
  it("reads day ranges, lists and closed days", () => {
    const s = parseOpeningHours("Mo-Fr 09:00-17:00; Sa,Su 10:00-14:00; We off")!;
    expect(weekdayLines(s)).toEqual([
      "Monday: 9:00 AM – 5:00 PM",
      "Tuesday: 9:00 AM – 5:00 PM",
      "Wednesday: Closed",
      "Thursday: 9:00 AM – 5:00 PM",
      "Friday: 9:00 AM – 5:00 PM",
      "Saturday: 10:00 AM – 2:00 PM",
      "Sunday: 10:00 AM – 2:00 PM",
    ]);
  });

  it("reads split shifts, comma-joined rules and holiday rules", () => {
    const s = parseOpeningHours("Mo-Fr 11:00-14:00,17:00-22:00, Sa 12:00-23:00; PH off")!;
    expect(weekdayLines(s)[0]).toBe("Monday: 11:00 AM – 2:00 PM, 5:00 PM – 10:00 PM");
    expect(weekdayLines(s)[5]).toBe("Saturday: 12:00 PM – 11:00 PM");
    expect(weekdayLines(s)[6]).toBe("Sunday: Closed");
  });

  it("applies times with no day to every day, and handles 24/7", () => {
    expect(weekdayLines(parseOpeningHours("08:00-20:00")!)[6]).toBe("Sunday: 8:00 AM – 8:00 PM");
    expect(weekdayLines(parseOpeningHours("24/7")!)[2]).toBe("Wednesday: Open 24 hours");
  });

  it.each(["by appointment", "Apr-Oct: Mo-Fr 09:00-17:00", "Mo-Fr 09:00+", "sunrise-sunset", "", "PH off"])(
    "gives up on %j instead of guessing",
    (raw) => {
      expect(parseOpeningHours(raw)).toBeNull();
    },
  );
});

describe("openStateAt", () => {
  const weekdays = parseOpeningHours("Mo-Fr 09:00-17:00")!;

  it("reports open with the closing time", () => {
    expect(openStateAt(weekdays, nj(0, "10:00"))).toEqual({ openNow: true, nextChange: iso(0, "17:00") });
  });

  it("reports closed with the next opening time", () => {
    expect(openStateAt(weekdays, nj(0, "08:00"))).toEqual({ openNow: false, nextChange: iso(0, "09:00") });
    // Saturday → next Monday.
    expect(openStateAt(weekdays, nj(5, "12:00")).openNow).toBe(false);
  });

  it("handles hours running past midnight, including Sunday into Monday", () => {
    const late = parseOpeningHours("Su 18:00-02:00")!;
    expect(openStateAt(late, nj(0, "01:00"))).toEqual({ openNow: true, nextChange: iso(0, "02:00") });
    expect(openStateAt(late, nj(0, "03:00")).openNow).toBe(false);
  });

  it("is always open for 24/7, and unknown without hours", () => {
    expect(openStateAt(parseOpeningHours("24/7"), nj(0, "03:00"))).toEqual({ openNow: true, nextChange: null });
    expect(openStateAt(null, nj(0, "03:00"))).toEqual({ openNow: null, nextChange: null });
  });
});
