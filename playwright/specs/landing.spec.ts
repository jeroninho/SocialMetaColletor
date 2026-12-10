import { test, expect, type Page } from "@playwright/test";

const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
];

async function openLanding(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("h1")).toHaveText(/números reais ou nada\./);
  await page.evaluate(() => document.fonts.ready);
}

test.describe("Landing: nav, hero and motif", () => {
  for (const vp of WIDTHS) {
    test(`h1 fits in two lines at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      const lines = await page.locator("h1").evaluate((el) => {
        const lh = parseFloat(getComputedStyle(el).lineHeight);
        return el.getBoundingClientRect().height / lh;
      });
      expect(lines).toBeLessThanOrEqual(2.02);
      if (vp.width === 390) {
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw).toBeLessThanOrEqual(390);
      }
    });
  }

  test("desktop navbar shows the three links and Entrar", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link", { name: "Produto" })).toHaveAttribute("href", "#produto");
    await expect(nav.getByRole("link", { name: "Como funciona" })).toHaveAttribute("href", "#como-funciona");
    await expect(nav.getByRole("link", { name: "Contato" })).toHaveAttribute("href", "#contato");
    await expect(nav.getByRole("link", { name: "Entrar" })).toHaveAttribute("href", "/login");
    for (const name of ["Produto", "Como funciona", "Contato", "Entrar"]) {
      await expect(nav.getByRole("link", { name })).toBeVisible();
    }
    await expect(page.getByRole("navigation", { name: "Atalhos" })).toBeHidden();
  });

  test("mobile hides the navbar links and shows the dock with the same destinations", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openLanding(page);
    await expect(page.getByRole("navigation", { name: "Principal" })).toBeHidden();
    const dock = page.getByRole("navigation", { name: "Atalhos" });
    await expect(dock).toBeVisible();
    const expected: Array<[string, string]> = [
      ["Produto", "#produto"],
      ["Como funciona", "#como-funciona"],
      ["Contato", "#contato"],
      ["Entrar", "/login"],
    ];
    for (const [name, href] of expected) {
      const link = dock.getByRole("link", { name });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", href);
    }
    for (const id of ["produto", "como-funciona", "contato"]) {
      await expect(page.locator(`#${id}`)).toHaveCount(1);
    }
  });

  test("Criar conta goes to /login?mode=register", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const cta = page.getByRole("link", { name: "Criar conta" });
    await expect(cta).toHaveAttribute("href", "/login?mode=register");
    await cta.click();
    await expect(page).toHaveURL(/\/login\?mode=register$/);
  });

  test("stays light (blue #1a4be0 button) even when the system prefers dark", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const bg = await page
      .getByRole("link", { name: "Criar conta" })
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe("rgb(26, 75, 224)");
  });

  test("with reduced motion every section and the h1 are fully opaque after scrolling", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    await page.evaluate(async () => {
      const step = Math.max(200, Math.floor(window.innerHeight / 2));
      for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 30));
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((r) => setTimeout(r, 100));
    });
    const opacities = await page.evaluate(() =>
      [...document.querySelectorAll("section, h1")].map((el) => ({
        tag: el.tagName + (el.id ? `#${el.id}` : ""),
        opacity: getComputedStyle(el).opacity,
      })),
    );
    expect(opacities.length).toBeGreaterThan(3);
    for (const o of opacities) expect(o, o.tag).toMatchObject({ opacity: "1" });
  });

  for (const vp of [WIDTHS[0], WIDTHS[2]]) {
    test(`no gradients and no resting shadows outside [data-ui] at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(1200);
      const offenders = await page.evaluate(() => {
        const out: string[] = [];
        for (const el of document.querySelectorAll("body *")) {
          if (el.closest("[data-ui]")) continue;
          const cs = getComputedStyle(el);
          const label = `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 60)}`;
          if (/gradient/.test(cs.backgroundImage)) out.push(`gradient: ${label}`);
          if (cs.boxShadow !== "none") out.push(`shadow: ${label} ${cs.boxShadow}`);
        }
        return out;
      });
      expect(offenders).toEqual([]);
    });
  }
});
