import { test, expect, makeTestUser } from "../fixtures/test-user.js";

// The login page renders two text-equivalent buttons in places (the tab
// switcher AND the form submit button can both read "Entrar"), so each
// spec scopes its selectors with stable data-testid attributes added in
// `artifacts/social-meta-collector/src/pages/login.tsx`:
//   - `[data-testid="tab-login"]` / `[data-testid="tab-register"]` — tab pills
//   - `[data-testid="button-submit"]` — form submit button
const tabRegister = "[data-testid='tab-register']";
const tabLogin = "[data-testid='tab-login']";
const submitButton = "[data-testid='button-submit']";

test.describe("Auth UI flow", () => {
  test("/login renders the email/senha form and Entrar button", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /Bem-vindo de volta/i })).toBeVisible();
    await expect(page.getByPlaceholder(/seu@email\.com/i)).toBeVisible();
    await expect(page.locator("input[type='password']")).toBeVisible();
    await expect(page.locator(submitButton)).toBeVisible();
    await expect(page.locator(submitButton)).toContainText(/Entrar/i);
  });

  test("submitting wrong credentials shows an inline error and stays on /login", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.getByPlaceholder(/seu@email\.com/i).fill("nobody@example.test");
    await page.locator("input[type='password']").fill("definitely-wrong");
    await page.locator(submitButton).click();

    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator("body")).toContainText(/inv[áa]lid|n[ãa]o encontrado|erro|wrong|incorret/i);
  });

  test("signup via the Cadastrar tab creates an account and lands on /dashboard", async ({ page }) => {
    const user = makeTestUser(`ui-signup-${Date.now()}`);

    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.locator(tabRegister).click();

    // Cadastrar mode adds a "Nome" field; email + senha are present in both modes.
    await page.getByPlaceholder(/Seu nome/i).fill(user.nome);
    await page.getByPlaceholder(/seu@email\.com/i).fill(user.email);
    await page.locator("input[type='password']").fill(user.senha);

    await page.locator(submitButton).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    expect(page.url()).toMatch(/\/dashboard/);
  });

  test("the Entrar/Cadastrar tab switcher toggles the Nome field on /login", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });

    // Default mode is Entrar — no Nome field is rendered.
    await expect(page.getByPlaceholder(/Seu nome/i)).toHaveCount(0);

    await page.locator(tabRegister).click();
    await expect(page.getByPlaceholder(/Seu nome/i)).toBeVisible();

    await page.locator(tabLogin).click();
    await expect(page.getByPlaceholder(/Seu nome/i)).toHaveCount(0);
  });

  test("login → dashboard → logout returns to /login and clears the token", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/dashboard/);

    // Logout button in the sidebar has title="Sair" (LogOut icon).
    await page.getByTestId("sidebar-rail").hover(); // expand the collapsed sidebar first
    await page.getByRole("button", { name: "Sair" }).click();

    await page.waitForURL(/\/login/, { timeout: 10_000 });
    const stored = await page.evaluate(() => window.localStorage.getItem("smc_token"));
    expect(stored).toBeNull();
  });

  test("/login?mode=register shows Seu nome without clicking the tab", async ({ page }) => {
    await page.goto("/login?mode=register", { waitUntil: "domcontentloaded" });
    await expect(page.getByPlaceholder(/Seu nome/i)).toBeVisible();
  });

  test("/login has no Apple button or text", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /Bem-vindo de volta/i })).toBeVisible();
    await expect(page.getByText(/apple/i)).toHaveCount(0);
  });

  test("register with unsafe next=//evil.com lands on /dashboard", async ({ page }) => {
    const user = makeTestUser(`ui-evil-${Date.now()}`);
    await page.goto("/login?mode=register&next=//evil.com", { waitUntil: "domcontentloaded" });
    await page.getByPlaceholder(/Seu nome/i).fill(user.nome);
    await page.getByPlaceholder(/seu@email\.com/i).fill(user.email);
    await page.locator("input[type='password']").fill(user.senha);
    await page.locator(submitButton).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    expect(new URL(page.url()).pathname).toBe("/dashboard");
  });

  test("login submit label is 16px and active tab is aria-pressed", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    const fs = await page.locator(submitButton).evaluate((el) => getComputedStyle(el).fontSize);
    expect(fs).toBe("16px");
    await expect(page.locator(tabLogin)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(tabRegister)).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("Login showcase (desktop panel)", () => {
  // Reduced motion: no entrance scale and no drift, so the boxes are the resting layout.
  test.use({ reducedMotion: "reduce" });

  const DESKTOP = [
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
    { width: 1280, height: 720 },
    { width: 1024, height: 768 },
  ];

  for (const vp of DESKTOP) {
    test(`every visible stage sits fully inside the panel at ${vp.width}x${vp.height}`, async ({ page }) => {
      await page.setViewportSize(vp);
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      const aside = page.locator("[data-login-showcase]");
      await expect(aside).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      const r = await aside.evaluate((el) => {
        const a = el.getBoundingClientRect();
        const stages = Array.from(el.querySelectorAll<HTMLElement>("[data-showcase-stage]"))
          .filter((s) => s.offsetParent !== null && getComputedStyle(s).display !== "none")
          .map((s) => {
            const b = s.getBoundingClientRect();
            // Share of the stage's height that is on screen inside the panel.
            const visibleH = Math.max(0, Math.min(b.bottom, a.bottom, window.innerHeight) - Math.max(b.top, a.top));
            return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, h: b.height, shown: visibleH / b.height };
          });
        return { aside: { top: a.top, bottom: Math.min(a.bottom, window.innerHeight), left: a.left, right: a.right }, stages };
      });

      // At least the blue "—" with the workspace switcher shows on every desktop size.
      expect(r.stages.length).toBeGreaterThanOrEqual(1);
      for (const s of r.stages) {
        // Never a sliver: a stage is either hidden or entirely in view.
        expect(s.shown).toBeGreaterThan(0.99);
        expect(s.top).toBeGreaterThanOrEqual(r.aside.top - 1);
        expect(s.bottom).toBeLessThanOrEqual(r.aside.bottom + 1);
        expect(s.left).toBeGreaterThanOrEqual(r.aside.left - 1);
        expect(s.right).toBeLessThanOrEqual(r.aside.right + 1);
      }
    });
  }

  test("the comparator stage shows on a tall desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-login-showcase]")).toBeVisible();
    const visible = await page
      .locator("[data-showcase-stage]")
      .evaluateAll((els) => els.filter((s) => (s as HTMLElement).offsetParent !== null).length);
    expect(visible).toBe(2);
  });

  for (const vp of [{ width: 1023, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    test(`the showcase is hidden below lg (${vp.width}px)`, async ({ page }) => {
      await page.setViewportSize(vp);
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await expect(page.locator(submitButton)).toBeVisible();
      await expect(page.locator("[data-login-showcase]")).toBeHidden();
    });
  }
});
