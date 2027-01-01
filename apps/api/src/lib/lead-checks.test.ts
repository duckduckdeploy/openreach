import { describe, expect, it } from "vitest";
import { FRESH_DAYS, pendingSteps, priceOf, readHomepage } from "./lead-checks";

const filler = `<p>${"We fix pipes all over town. ".repeat(20)}</p>`;

describe("readHomepage", () => {
  it("finds what a visitor would find", () => {
    const { page, emails } = readHomepage(
      `<head><meta name="viewport" content="width=device-width"></head>${filler}<a href="tel:+15125550100">Call</a> hello@ace.com <form><input type="email"><textarea></textarea></form><a href="https://www.instagram.com/ace">ig</a> &copy; 2015-2024`,
      "https://ace.com/",
      { phone: null },
    );
    expect(page).toMatchObject({ https: true, readable: true, mobileReady: true, hasPhone: true, hasEmail: true, hasForm: true, socials: ["instagram.com"], copyrightYear: 2024 });
    expect(emails).toEqual(["hello@ace.com"]);
  });

  it("matches the business's own number however it is written", () => {
    expect(readHomepage(`${filler} 512 . 555 . 0100`, "http://ace.com", { phone: "+1 (512) 555-0100" }).page).toMatchObject({ hasPhone: true, https: false });
    expect(readHomepage(filler, "https://ace.com", { phone: "+1 (512) 555-0100" }).page).toMatchObject({ hasPhone: false, hasEmail: false, hasForm: false, mobileReady: false, readable: true });
  });

  it("does not trust an almost empty page, and ignores what is only in scripts", () => {
    expect(readHomepage("<script>© 2001 a@b.com</script><div id=root></div>", "https://ace.com", { phone: null })).toMatchObject({ page: { readable: false, copyrightYear: null }, emails: [] });
  });

  it("does not call a page outdated when its copyright runs to today", () => {
    const year = (html: string) => readHomepage(filler + html, "https://ace.com", { phone: null }).page.copyrightYear;
    for (const line of ["© 2018 - <script>document.write(new Date().getFullYear())</script>", "© 2015 - Present", "© Ace Plumbing, est. 1987"]) expect([line, year(line)]).toEqual([line, null]);
    for (const line of ["© 2012 to 2026", "&copy; 2015 &ndash; 2026", "Copyright Ace 2026"]) expect([line, year(line)]).toEqual([line, 2026]);
  });

  it("reads past large styles, and claims nothing about a page it saw only part of", () => {
    const styles = `<style>${"a{color:red}".repeat(40_000)}</style>`;
    expect(readHomepage(`${filler}${styles}<a href="tel:1">Call</a>`, "https://ace.com", { phone: null }).page).toMatchObject({ readable: true, hasPhone: true });
    expect(readHomepage(filler.repeat(1000), "https://ace.com", { phone: null }).page.readable).toBe(false);
  });

  it("stays quick on hostile pages", () => {
    const start = performance.now();
    for (const bit of ["<script>", "<", "copyright ", "1 ", "<meta "]) readHomepage(bit.repeat(200_000), "https://ace.com", { phone: "5125550100" });
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

describe("pendingSteps", () => {
  const lead = { domain: "ace.com", reviews: 40 };
  const now = Date.parse("2027-01-31T00:00:00Z");
  const speed = { at: "2027-01-20T00:00:00Z", performance: 50, seo: 50, accessibility: 50, largestPaintMs: 1 };

  it("prices a full check, and only what is missing or old after that", () => {
    const all = pendingSteps(lead, {}, ["website", "screenshot", "reviews", "ads"], false, now);
    expect(priceOf(all)).toEqual({ min: 0.1, max: 0.11 });
    expect(pendingSteps(lead, { speed }, ["website"], false, now)).toEqual(["page"]);
    expect(pendingSteps(lead, { speed }, ["website"], true, now)).toEqual(["speed", "page"]);
    expect(pendingSteps(lead, { speed }, ["website"], false, now + FRESH_DAYS * 86_400_000)).toEqual(["speed", "page"]);
  });

  it("buys nothing that a business does not have", () => {
    expect(pendingSteps({ domain: "facebook.com", reviews: 0 }, {}, ["website", "screenshot", "reviews", "ads", "traffic"], false)).toEqual([]);
    // Figures for a shared address are the platform's own.
    expect(pendingSteps({ domain: "ace.wixsite.com", reviews: 0 }, {}, ["traffic"], false)).toEqual([]);
  });

  it("names what a site is built with, from its code alone", () => {
    const platform = (html: string) => readHomepage(html, "https://a.com", { phone: null }).page.platform;
    expect(platform('<link href="https://a.com/wp-content/themes/x.css">')).toBe("WordPress");
    expect(platform('<img src="https://static.wixstatic.com/media/x.png">')).toBe("Wix");
    expect(platform("<p>We build Shopify and WordPress sites</p>")).toBeNull();
  });
});
