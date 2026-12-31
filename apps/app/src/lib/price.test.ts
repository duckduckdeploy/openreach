import { expect, it } from "vitest";
import { monitorPrice, priceRange } from "./price";

it("words prices as a sum, a range or a minimum", () => {
  expect(priceRange({ min: 0.2, max: 0.2 })).toBe("$0.20");
  expect(priceRange({ min: 0.2, max: 0.6 })).toBe("$0.20–$0.60");
  expect(priceRange({ min: 0, max: 0.25 })).toBe("up to $0.25");
  expect(priceRange({ min: 0.21, max: null })).toBe("from $0.21");
  expect(priceRange({ min: 0, max: 0 })).toBe("free");
});

it("words a monitor's price per run and month", () => {
  expect(monitorPrice({ run: { min: 0.2, max: 0.2 }, month: { min: 6, max: 6 } })).toBe("$0.20 a run, $6.00 a month");
  expect(monitorPrice({ run: { min: 0.2, max: 0.3 }, month: { min: 0, max: 0 } })).toBe("$0.20–$0.30 a run");
  expect(monitorPrice({ run: { min: 0.21, max: null }, month: { min: 0.9, max: null } })).toBe("from $0.21 a run, from $0.90 a month");
  expect(monitorPrice({ run: { min: 0, max: 0 }, month: { min: 0, max: 0 } })).toBe("free to run");
});
