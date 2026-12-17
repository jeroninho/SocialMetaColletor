import { test, expect } from "@playwright/test";

test.describe("Theme foundation (direction C)", () => {
  test("uses Schibsted Grotesk as the only font", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    const heading = page.getByRole("heading", { name: /Bem-vindo de volta/i });
    await expect(heading).toBeVisible();

    await page.evaluate(() => document.fonts.load("16px 'Schibsted Grotesk'"));
    await page.evaluate(() => document.fonts.ready);

    const bodyFamily = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(bodyFamily).toContain("Schibsted Grotesk");

    const headingFamily = await heading.evaluate((el) => getComputedStyle(el).fontFamily);
    expect(headingFamily).not.toMatch(/Inter|Fraunces/);

    const faces = await page.evaluate(() =>
      Array.from(document.fonts).map((f) => ({ family: f.family.replace(/["']/g, ""), status: f.status })),
    );
    expect(faces.some((f) => f.family === "Schibsted Grotesk" && f.status === "loaded")).toBe(true);
    expect(faces.map((f) => f.family)).not.toContain("Inter");
    expect(faces.map((f) => f.family)).not.toContain("Fraunces");
  });

  test("--primary is #1a4be0 in light mode", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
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

  test(".display and .motif utilities have the spec values", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    const r = await page.evaluate(() => {
      const mk = (cls: string) => {
        const el = document.createElement("div");
        el.className = cls;
        el.style.fontSize = "100px";
        el.style.width = "100px";
        el.style.height = "10px";
        document.body.appendChild(el);
        const cs = getComputedStyle(el);
        const out = {
          weight: cs.fontWeight,
          tracking: cs.letterSpacing,
          lineHeight: cs.lineHeight,
          radius: cs.borderTopLeftRadius,
          bg: cs.backgroundColor,
        };
        el.remove();
        return out;
      };
      return { display: mk("display"), motif: mk("motif") };
    });
    expect(r.display.weight).toBe("800");
    expect(r.display.tracking).toBe("-5px");
    expect(r.display.lineHeight).toBe("88px");
    expect(parseFloat(r.motif.radius)).toBeGreaterThanOrEqual(9999);
    expect(r.motif.bg).toBe("rgb(26, 75, 224)");
  });

  test(".btn-primary is a blue pill", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    const r = await page.evaluate(() => {
      const el = document.createElement("button");
      el.className = "btn-primary";
      document.body.appendChild(el);
      const cs = getComputedStyle(el);
      const out = { bg: cs.backgroundColor, color: cs.color, radius: parseFloat(cs.borderTopLeftRadius) };
      el.remove();
      return out;
    });
    expect(r.bg).toBe("rgb(26, 75, 224)");
    expect(r.color).toBe("rgb(255, 255, 255)");
    expect(r.radius).toBeGreaterThanOrEqual(9999);
  });
});
