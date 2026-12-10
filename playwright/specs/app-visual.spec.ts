import { test, expect, makeTestUser } from "../fixtures/test-user.js";

const ROUTES = [
  { path: "/dashboard", slug: "dashboard" },
  { path: "/instagram", slug: "instagram" },
  { path: "/workspace/membros", slug: "membros" },
  { path: "/fetch", slug: "fetch" },
  { path: "/connections", slug: "connections" },
] as const;
const REQUIRES_PRIMARY = new Set(["dashboard", "connections", "instagram", "membros"]);
const THEMES = ["light", "dark"] as const;
const SIZES = [
  { w: 1440, h: 900 },
  { w: 390, h: 844 },
] as const;

for (const theme of THEMES) {
  test.describe(`Internal screens, ${theme}`, () => {
    test(`fonts, primary button and screenshots (${theme})`, async ({ page, registerAndLogin }) => {
      test.setTimeout(120_000);
      await page.addInitScript((t: string) => window.localStorage.setItem("smc-theme", t), theme);
      await registerAndLogin(page, makeTestUser(`visual-${theme}-${Date.now()}`));

      for (const size of SIZES) {
        await page.setViewportSize({ width: size.w, height: size.h });
        for (const route of ROUTES) {
          await page.goto(route.path);
          await expect(page.locator("h1:visible, h2:visible").first()).toBeVisible({ timeout: 15_000 });
          await page.waitForLoadState("networkidle");
          await page.waitForFunction(() => document.querySelectorAll(".animate-pulse").length === 0, undefined, { timeout: 10_000 }).catch(() => {});
          await page.evaluate(() => document.fonts.load("600 16px 'Schibsted Grotesk'"));
          await page.evaluate(() => document.fonts.ready);
          expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(theme === "dark");

          const result = await page.evaluate(() => {
            const visible = (el: Element) => {
              const r = el.getBoundingClientRect();
              const cs = getComputedStyle(el);
              return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
            };
            const headings = Array.from(document.querySelectorAll("h1, h2"))
              .filter(visible)
              .map((el) => getComputedStyle(el).fontFamily);
            const mono = Array.from(document.body.querySelectorAll("*"))
              .filter((el) => visible(el) && !el.closest("pre, code, svg"))
              .filter((el) => /mono|courier|consolas/i.test(getComputedStyle(el).fontFamily))
              .map((el) => `${el.tagName}.${(el.getAttribute("class") ?? "").slice(0, 60)}`);
            const probe = document.createElement("div");
            probe.style.backgroundColor = "hsl(var(--primary))";
            document.body.appendChild(probe);
            const primary = getComputedStyle(probe).backgroundColor;
            probe.remove();
            const btn = Array.from(document.querySelectorAll("button.bg-primary, a.bg-primary")).find(visible);
            return { headings, mono, primary, btnBg: btn ? getComputedStyle(btn).backgroundColor : null };
          });

          expect(result.headings.length, `${route.path} has visible headings`).toBeGreaterThan(0);
          for (const f of result.headings) expect(f).toContain("Schibsted Grotesk");
          expect(result.mono, `${route.path} monospace outside pre/code`).toEqual([]);
          if (REQUIRES_PRIMARY.has(route.slug)) {
            expect(result.btnBg, `${route.path} shows a primary button`).not.toBeNull();
          }
          if (result.btnBg !== null) expect(result.btnBg).toBe(result.primary);

          if (size.w === 390) {
            const overflow = await page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            );
            expect(overflow, `${route.path} has no horizontal overflow at 390px`).toBeLessThanOrEqual(0);
            if (route.slug === "membros") {
              const box = await page.getByRole("combobox", { name: /^Papel de / }).first().boundingBox();
              expect(box).not.toBeNull();
              expect(box!.x).toBeGreaterThanOrEqual(0);
              expect(box!.x + box!.width).toBeLessThanOrEqual(size.w);
              const remove = await page.getByRole("button", { name: /^Remover / }).first().boundingBox();
              expect(remove!.x + remove!.width).toBeLessThanOrEqual(size.w);
            }
          }

          await page.screenshot({
            path: `test-results/visual/${route.slug}-${theme}-${size.w}.png`,
            fullPage: true,
          });
        }
      }
    });
  });
}

test("landing keeps a white document background in dark theme and restores it on client-side navigation", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("smc-theme", "dark"));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  const bgs = () =>
    page.evaluate(() => ({
      html: getComputedStyle(document.documentElement).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
      inline: document.documentElement.style.backgroundColor,
    }));
  expect((await bgs()).html).toBe("rgb(255, 255, 255)");
  // Client-side navigation (no reload): the unmount cleanup must restore the app theme.
  await page.evaluate(() => {
    (window as unknown as { __noReload: boolean }).__noReload = true;
  });
  await page.getByRole("link", { name: "Entrar" }).first().click();
  await expect(page.getByRole("heading", { name: /Bem-vindo de volta/i })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);
  const after = await bgs();
  expect(after.inline).toBe("");
  expect(after.body).toBe("rgb(17, 17, 17)");
});
