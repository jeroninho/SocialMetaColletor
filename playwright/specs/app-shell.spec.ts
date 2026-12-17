import { test, expect, makeTestUser } from "../fixtures/test-user.js";

test.describe("App shell sidebar", () => {
  test("owner sees Membros, viewer does not (desktop)", async ({ browser, registerAndLogin, apiBaseUrl }) => {
    test.setTimeout(90_000); // registers two users; slow under full-suite load
    const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ownerPage = await ownerCtx.newPage();
    const owner = await registerAndLogin(ownerPage, makeTestUser(`shell-o-${Date.now()}`));

    // Owner token via API login.
    const ownerLogin = await ownerPage.request.post(`${apiBaseUrl}/api/auth/login`, {
      data: { email: owner.email, senha: owner.senha },
    });
    const ownerToken = ((await ownerLogin.json()) as { token: string }).token;
    const wsRes = await ownerPage.request.get(`${apiBaseUrl}/api/workspaces`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const wsId = ((await wsRes.json()) as { workspaces: { id: string }[] }).workspaces[0]!.id;
    const inv = await ownerPage.request.post(`${apiBaseUrl}/api/workspaces/${wsId}/invites`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
      data: { role: "viewer" },
    });
    const inviteUrl = ((await inv.json()) as { url: string }).url;
    const inviteToken = inviteUrl.split("/").pop()!;

    const viewerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const viewerPage = await viewerCtx.newPage();
    const viewer = await registerAndLogin(viewerPage, makeTestUser(`shell-v-${Date.now()}`));
    const vLogin = await viewerPage.request.post(`${apiBaseUrl}/api/auth/login`, {
      data: { email: viewer.email, senha: viewer.senha },
    });
    const viewerToken = ((await vLogin.json()) as { token: string }).token;
    const acc = await viewerPage.request.post(`${apiBaseUrl}/api/invites/${inviteToken}/accept`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    expect(acc.ok()).toBeTruthy();
    await viewerPage.addInitScript((id: string) => window.localStorage.setItem("smc_workspace", id), wsId);

    await ownerPage.goto("/dashboard");
    await ownerPage.getByTestId("sidebar-rail").hover();
    await expect(ownerPage.getByRole("link", { name: "Membros" })).toBeVisible({ timeout: 10_000 });

    await viewerPage.goto("/dashboard");
    await viewerPage.getByTestId("sidebar-rail").hover();
    await expect(viewerPage.getByRole("link", { name: "Dashboard" })).toBeVisible({ timeout: 10_000 });
    await expect(viewerPage.getByRole("link", { name: "Membros" })).toHaveCount(0);

    await ownerCtx.close();
    await viewerCtx.close();
  });

  test("mobile drawer opens, lists workspace, navigates and closes", async ({ page, registerAndLogin }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const user = await registerAndLogin(page, makeTestUser(`shell-m-${Date.now()}`));
    await page.goto("/youtube");
    await page.getByRole("button", { name: "Abrir menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer).toBeVisible();
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
    await expect(drawer.getByRole("link", { name: "Membros" })).toBeVisible();
    // Escape closes immediately and returns focus to the trigger.
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("button", { name: "Abrir menu" })).toBeFocused();
    await page.getByRole("button", { name: "Abrir menu" }).click();
    await expect(drawer).toBeVisible();
    await drawer.getByTestId("workspace-switcher").click();
    await expect(page.getByRole("menuitem", { name: new RegExp(`Pessoal de ${user.nome}`) })).toBeVisible();
    await page.keyboard.press("Escape");
    await drawer.getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(drawer).toBeHidden();
  });

  test("Sair goes to /login and clears the workspace key", async ({ page, registerAndLogin }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerAndLogin(page, makeTestUser(`shell-s-${Date.now()}`));
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: "Membros" })).toBeVisible({ timeout: 10_000 });
    expect(await page.evaluate(() => localStorage.getItem("smc_workspace"))).not.toBeNull();
    await page.getByTestId("sidebar-rail").hover(); // expand the panel like a user would
    await page.getByRole("button", { name: "Sair" }).click();
    await page.waitForURL(/\/login/);
    expect(await page.evaluate(() => localStorage.getItem("smc_workspace"))).toBeNull();
  });

  test("desktop: switching workspace from the panel keeps it open and focused", async ({
    page,
    registerAndLogin,
    apiBaseUrl,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const suffix = `shell-ws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const user = await registerAndLogin(page, makeTestUser(suffix));

    // Second workspace via the API, same calls the owner/viewer test uses.
    const login = await page.request.post(`${apiBaseUrl}/api/auth/login`, {
      data: { email: user.email, senha: user.senha },
    });
    const token = ((await login.json()) as { token: string }).token;
    const secondName = `Segundo ${suffix}`;
    const created = await page.request.post(`${apiBaseUrl}/api/workspaces`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { name: secondName },
    });
    expect(created.status()).toBe(201);

    await page.goto("/dashboard");
    const rail = page.getByTestId("sidebar-rail");
    const switcher = page.locator('[data-testid="workspace-switcher"]:visible');
    await expect(switcher).toContainText(`Pessoal de ${user.nome}`, { timeout: 10_000 });

    await rail.hover();
    await expect(rail).toHaveAttribute("aria-expanded", "true");
    await switcher.click();
    await page.getByRole("menuitem", { name: new RegExp(secondName) }).click();

    await expect(switcher).toContainText(secondName);
    await expect(rail).toHaveAttribute("aria-expanded", "true");
    await expect(switcher).toBeVisible();
    await expect(switcher).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);

    // Escape closes only the menu: the panel stays open and focus returns to the switcher.
    await switcher.click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(rail).toHaveAttribute("aria-expanded", "true");
    await expect(switcher).toBeFocused();

    // The portaled "Criar workspace" dialog also holds the panel and hands focus back.
    const thirdName = `Terceiro ${suffix}`;
    await switcher.click();
    await page.getByRole("menuitem", { name: "Criar workspace" }).click();
    const dialog = page.getByRole("dialog", { name: "Criar workspace" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Nome do workspace").fill(thirdName);
    await dialog.getByRole("button", { name: "Criar" }).click();
    await expect(dialog).toBeHidden();
    await expect(switcher).toContainText(thirdName);
    await expect(rail).toHaveAttribute("aria-expanded", "true");
    await expect(switcher).toBeFocused();
  });

  test("touch: tapping the rail opens the sidebar without hover",async ({ browser, registerAndLogin }) => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
    const page = await ctx.newPage();
    await registerAndLogin(page, makeTestUser(`shell-t-${Date.now()}`));
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Abrir menu lateral" }).tap();
    const sair = page.getByRole("button", { name: "Sair" });
    await expect(sair).toBeVisible();
    await sair.tap();
    await page.waitForURL(/\/login/);
    await ctx.close();
  });
});
