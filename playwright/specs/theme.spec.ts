import { test, expect } from "@playwright/test";

test.describe("Theme foundation (direction C)", () => {
  test("uses Schibsted Grotesk as the only font", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => document.fonts.ready);

    const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(family).toContain("Schibsted Grotesk");

    const loaded = await page.evaluate(() => document.fonts.check("16px 'Schibsted Grotesk'"));
    expect(loaded).toBe(true);

    const families = await page.evaluate(() => Array.from(document.fonts).map((f) => f.family.replace(/["']/g, "")));
    expect(families).not.toContain("Inter");
    expect(families).not.toContain("Fraunces");
  });

  test("--primary is #1a4be0 in light mode", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    // --primary is stored as HSL channels; resolve it through a probe element.
    const rgb = await page.evaluate(() => {
      const el = document.createElement("div");
      el.style.color = "hsl(var(--primary))";
      document.body.appendChild(el);
      const c = getComputedStyle(el).color;
      el.remove();
      return c;
    });
    expect(rgb).toBe("rgb(26, 75, 224)");
  });

  test("dark class gives a #111111 body background", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe("rgb(17, 17, 17)");
  });
});
