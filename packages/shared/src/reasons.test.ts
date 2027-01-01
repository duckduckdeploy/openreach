import { describe, expect, it } from "vitest";
import { type LeadCheck, leadReasons, leadScore, reviewThemes } from "./index";

const lead = { website: "https://ace.com", domain: "ace.com", rating: 4.6, reviews: 120, status: "OPERATIONAL" };
const at = "2027-01-01T00:00:00.000Z";
const page = { at, url: "https://ace.com/", https: true, readable: true, mobileReady: true, hasPhone: true, hasEmail: true, hasForm: true, socials: [], copyrightYear: 2026 };
const speed = { at, performance: 92, seo: 95, accessibility: 90, largestPaintMs: 1800 };
const ids = (checks: LeadCheck, over = {}) => leadReasons({ ...lead, ...over }, checks, new Date(at)).map((reason) => reason.id);

describe("leadReasons", () => {
  it("has nothing to say about a business that is doing well", () => {
    expect(ids({ speed, page, reviews: { at, read: 100, answered: 60, themes: [] }, ads: { at, found: 0, lastShown: null } })).toEqual([]);
  });

  it("counts a Facebook page as no website, and ignores website checks then", () => {
    const reasons = leadReasons({ ...lead, domain: "facebook.com" }, { speed: { ...speed, performance: 10 } });
    expect(reasons).toEqual([{ id: "no-website", weight: 40, text: "No website of its own, only facebook.com" }]);
  });

  it("says what is wrong in words that can be checked", () => {
    const reasons = leadReasons(
      { ...lead, rating: 3.4, reviews: 8 },
      { speed: { ...speed, performance: 31, largestPaintMs: 8120 }, page: { ...page, https: false, mobileReady: false, hasPhone: false, copyrightYear: 2019 }, reviews: { at, read: 100, answered: 3, themes: [{ id: "calls", count: 12, examples: [] }] }, ads: { at, found: 1, lastShown: at } },
      new Date(at),
    );
    const text = reasons.map((reason) => reason.text);
    expect(text).toContain("Slow on a phone: 31 out of 100, main content after 8.1 seconds");
    expect(text).toContain("12 of the last 100 reviews mention missed calls or no reply");
    expect(text).toContain("Answered only 3 of its last 100 reviews");
    expect(text).toContain("1 Google ad found for its website, so it seems to pay for customers already");
    expect(text).toContain("Homepage still says 2019");
    expect(leadScore(reasons)).toBe(100);
    expect(reasons.map((r) => r.weight)).toEqual(reasons.map((r) => r.weight).sort((a, b) => b - a));
  });

  it("does not claim a page lacks something when it could not be read", () => {
    expect(ids({ page: { ...page, readable: false, mobileReady: false, hasPhone: false, hasEmail: false, hasForm: false } })).toEqual([]);
  });

  it("gives no reason to contact a business that has closed", () => {
    expect(ids({}, { status: "CLOSED_PERMANENTLY", domain: null, reviews: 0 })).toEqual([]);
  });
});

describe("reviewThemes", () => {
  it("counts each unhappy review once per theme and leaves praise alone", () => {
    const themes = reviewThemes([
      { rating: 1, text: "Called twice, nobody answered. Left a voicemail, no reply." },
      { rating: 2, text: "They didn’t return my calls" },
      { rating: 5, text: "Never missed a call, no one answers faster" },
      { rating: 1, text: "He was so rude" },
      { rating: 1, text: null },
    ]);
    expect(themes.map((theme) => [theme.id, theme.count])).toEqual([["calls", 2], ["rude", 1]]);
    expect(themes[0]?.examples[0]).toContain("nobody answered");
  });

  it("does not mistake other complaints for missed calls, booking trouble or rudeness", () => {
    const innocent = ["I will not return to this place", "Never returned after that", "We won't call them again", "Do not call these people", "They never picked up the trash", "didn't pick the right size", "The website works great", "He was not rude, just slow"];
    expect(reviewThemes(innocent.map((text) => ({ rating: 1, text })))).toEqual([]);
    const calls = ["No one returned my call", "Nobody picked up when I rang", "They never answered the phone.", "He never called me back", "Didn't get back to me for weeks", "It goes to voicemail every time", "never replied to my email"];
    expect(reviewThemes(calls.map((text) => ({ rating: 1, text })))).toMatchObject([{ id: "calls", count: calls.length }]);
    expect(reviewThemes([{ rating: 2, text: "The website doesn't work" }, { rating: 2, text: "online booking is broken" }])).toMatchObject([{ id: "booking", count: 2 }]);
  });

  it("stays quick on long junk", () => {
    const start = performance.now();
    reviewThemes(Array.from({ length: 100 }, () => ({ rating: 1, text: "waited over didn't ".repeat(10_000) })));
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
