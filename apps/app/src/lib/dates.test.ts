import { describe, expect, it } from "vitest";
import { lastMonth, localDay, showDay } from "./dates";

describe("calendar days", () => {
  it("uses the user's own day and rolls over months and years", () => {
    expect(localDay(0, new Date(2027, 0, 1, 23, 59))).toBe("2027-01-01");
    expect(localDay(0, new Date(2027, 0, 1, 0, 1))).toBe("2027-01-01");
    expect(localDay(7, new Date(2026, 11, 28))).toBe("2027-01-04");
  });
  it("knows last month, also in January and after a long month", () => {
    expect(lastMonth(new Date(2027, 0, 31))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(lastMonth(new Date(2028, 2, 31))).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
  it("shows the same day it was given", () => {
    expect(showDay("2027-01-31")).toContain("31");
    expect(showDay(null)).toBe("—");
  });
});
