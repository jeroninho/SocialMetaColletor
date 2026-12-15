import { test, expect } from "../fixtures/test-user.js";

/**
 * /connections page is driven by GET /api/auth/status. We mock that response
 * with `page.route()` to assert the three UI contracts that the route handler
 * is responsible for: connected, needs-reconnect (banner), and disconnected.
 *
 * The connect button navigates to /api/auth/{platform}/connect — we intercept
 * the navigation to verify the link without depending on real Google OAuth.
 */

const STATUS_RE = /\/api\/auth\/status$/;

/** Not connected, app configured: the shape GET /auth/status returns per platform. */
const NOT_CONNECTED = { connected: false, configured: true, status: null, statusReason: null };

function buildStatus(overrides: Record<string, unknown> = {}) {
  return {
    youtube: NOT_CONNECTED,
    instagram: NOT_CONNECTED,
    facebook: NOT_CONNECTED,
    tiktok: NOT_CONNECTED,
    twitter: NOT_CONNECTED,
    ga4: NOT_CONNECTED,
    threads: NOT_CONNECTED,
    ...overrides,
  };
}

test.describe("Connections page UI", () => {
  test("unauthenticated /connections bounces to /login", async ({ page }) => {
    await page.context().clearCookies();
    await page.addInitScript(() => window.localStorage.removeItem("smc_token"));
    await page.goto("/connections", { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/login/, { timeout: 10_000 });
  });

  test("renders one card per supported platform when authenticated", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(buildStatus()) }),
    );

    await page.goto("/connections", { waitUntil: "domcontentloaded" });
    const body = page.locator("body");
    await expect(body).toContainText(/YouTube/i, { timeout: 10_000 });
    await expect(body).toContainText(/Instagram/i, { timeout: 10_000 });
    await expect(body).toContainText(/Facebook/i, { timeout: 10_000 });
    await expect(body).toContainText(/TikTok/i, { timeout: 10_000 });
    await expect(body).toContainText(/Twitter|X\b/i, { timeout: 10_000 });
  });

  test("happy path: a fully-connected YouTube account shows the Conectado badge", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(
          buildStatus({
            youtube: {
              connected: true,
              accountName: "test-channel",
              connectedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              needsReconnect: false,
              missingScopes: [],
              configured: true,
              status: "active",
              statusReason: null,
            },
          }),
        ),
      }),
    );

    await page.goto("/connections", { waitUntil: "domcontentloaded" });
    const badge = page.getByTestId("badge-youtube-status");
    await expect(badge).toContainText(/Conectado/i, { timeout: 10_000 });
    // The reconnect banner must NOT appear on the happy path.
    await expect(page.getByTestId("alert-youtube-reconnect")).toHaveCount(0);
  });

  test("needsReconnect=true shows the reconnect notice and Reconectar button", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(
          buildStatus({
            youtube: {
              connected: true,
              accountName: "test-channel",
              connectedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              needsReconnect: true,
              missingScopes: ["https://www.googleapis.com/auth/yt-analytics.readonly"],
              configured: true,
              status: "active",
              statusReason: "scope_missing",
            },
          }),
        ),
      }),
    );

    await page.goto("/connections", { waitUntil: "domcontentloaded" });

    const card = page.getByTestId("card-platform-youtube");
    await expect(card).toContainText(/Faltam permissões/i, { timeout: 10_000 });
    // No CONECTADO badge while a reconnect is required.
    await expect(page.getByTestId("badge-youtube-status")).toHaveCount(0);

    const button = page.getByTestId("button-connect-youtube");
    await expect(button).toBeVisible();
    await expect(button).toHaveText(/Reconectar/i);
  });

  test("clicking Conectar triggers navigation to /api/auth/youtube/connect", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(buildStatus()) }),
    );

    // The connect flow first POSTs /api/auth/connect-nonce, then redirects.
    let nonceCalled = false;
    await page.route(/\/api\/auth\/connect-nonce$/, (route) => {
      nonceCalled = true;
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ nonce: "test-nonce" }) });
    });

    // Intercept the connect endpoint so the test never actually hits Google.
    let connectCalled = false;
    await page.route(/\/api\/auth\/youtube\/connect\?nonce=test-nonce$/, (route) => {
      connectCalled = true;
      return route.fulfill({
        status: 302,
        headers: { location: "/connections?oauth_status=success&platform=youtube" },
        body: "",
      });
    });

    await page.goto("/connections", { waitUntil: "domcontentloaded" });
    await page.getByTestId("button-connect-youtube").click();

    await expect.poll(() => connectCalled, { timeout: 5000 }).toBe(true);
    expect(nonceCalled).toBe(true);
  });

  test("card states: not configured, connect, connected, needs_reconnect", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(
          buildStatus({
            instagram: { connected: false, configured: false, status: null, statusReason: null },
            youtube: {
              connected: true, accountName: "canal-ok", configured: true, status: "active", statusReason: null,
              needsReconnect: false, missingScopes: [], expiresAt: new Date(Date.now() - 3600_000).toISOString(),
            },
            facebook: {
              connected: true, accountName: "pagina", configured: true, status: "needs_reconnect",
              statusReason: "revoked", needsReconnect: true, missingScopes: [],
            },
          }),
        ),
      }),
    );
    await page.goto("/connections", { waitUntil: "domcontentloaded" });

    const ig = page.getByTestId("card-platform-instagram");
    await expect(ig).toContainText("Rede ainda não disponível", { timeout: 10_000 });
    await expect(page.getByTestId("button-connect-instagram")).toHaveCount(0);

    await expect(page.getByTestId("button-connect-tiktok")).toHaveText(/Conectar/);

    // The UI trusts `status`: an old expiresAt on an active connection is not "Token expirado".
    const yt = page.getByTestId("card-platform-youtube");
    await expect(yt).toContainText("canal-ok");
    await expect(page.getByTestId("badge-youtube-status")).toContainText(/Conectado/i);
    await expect(yt).not.toContainText(/Token expirado/i);
    await expect(page.getByTestId("button-disconnect-youtube")).toBeVisible();

    const fb = page.getByTestId("card-platform-facebook");
    await expect(fb).toContainText("O Facebook encerrou o acesso desta conta. Conecte de novo para continuar.");
    await expect(page.getByTestId("button-connect-facebook")).toHaveText(/Reconectar/);
    await expect(page.getByTestId("button-disconnect-facebook")).toBeVisible();
  });

  test("oauth error redirect shows the pt-BR message and no English", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(buildStatus()) }),
    );
    await page.goto("/connections?oauth_status=error&platform=youtube&reason=access_denied", {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByText("A conexão foi cancelada", { exact: false }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("body")).not.toContainText(/access_denied|denied|error occurred/i);
    await expect(page).toHaveURL(/\/connections$/);
  });

  test("oauth error redirect without platform still shows a message", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(buildStatus()) }),
    );
    await page.goto("/connections?oauth_status=error&reason=flow_expired", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("O pedido de conexão expirou", { exact: false }).first()).toBeVisible({
      timeout: 10_000,
    });
  });

  test("an unknown platform in the redirect is never echoed in the toast (no spoofing)", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(buildStatus()) }),
    );
    const spoof = "<b>xyz</b>";
    await page.goto(`/connections?oauth_status=success&platform=${encodeURIComponent(spoof)}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByText("Conexão com a rede concluída!", { exact: false }).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator("body")).not.toContainText(spoof);
    await expect(page.locator("body")).not.toContainText("xyz");

    await page.goto(`/connections?oauth_status=error&platform=${encodeURIComponent(spoof)}&reason=provider_error`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByText("A rede não conseguiu concluir a conexão", { exact: false }).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator("body")).not.toContainText("xyz");
  });

  test("disconnect asks for confirmation; only the confirm button POSTs", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    const connected = (name: string) => ({
      connected: true, accountName: name, configured: true, status: "active", statusReason: null,
      needsReconnect: false, missingScopes: [],
    });
    await page.route(STATUS_RE, (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(buildStatus({ youtube: connected("canal-yt"), ga4: connected("prop-ga4") })),
      }),
    );
    let posts = 0;
    await page.route(/\/api\/auth\/youtube\/disconnect$/, (route) => {
      posts += 1;
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ success: true, message: "ok", revoked: false }),
      });
    });

    await page.goto("/connections", { waitUntil: "domcontentloaded" });
    await page.getByTestId("button-disconnect-youtube").click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Desconectar YouTube?");
    await expect(dialog).toContainText("canal-yt");
    await expect(dialog).toContainText(/acesso no Google continua ativo/i);

    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog).toHaveCount(0);
    expect(posts).toBe(0);

    await page.getByTestId("button-disconnect-youtube").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Desconectar" }).click();
    await expect.poll(() => posts, { timeout: 5000 }).toBe(1);
  });

  test("PlatformGate on /youtube with needs_reconnect shows Reconectar and no charts", async ({ page, registerAndLogin }) => {
    await registerAndLogin(page);
    await page.route(STATUS_RE, (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(
          buildStatus({
            youtube: {
              connected: true, accountName: "canal", configured: true, status: "needs_reconnect",
              statusReason: "revoked", needsReconnect: true, missingScopes: [],
            },
          }),
        ),
      }),
    );
    await page.goto("/youtube", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("button-reconnect-youtube")).toHaveText(/Reconectar/, { timeout: 10_000 });
    await expect(page.getByText("O Google encerrou o acesso desta conta.", { exact: false })).toBeVisible();
    await expect(page.locator(".recharts-wrapper")).toHaveCount(0);
  });

  for (const platform of ["tiktok", "twitter"] as const) {
    test(`/${platform}: stale active status + 409 needs_reconnect shows Reconectar, not empty tiles`, async ({ page, registerAndLogin }) => {
      await registerAndLogin(page);
      await page.route(STATUS_RE, (route) =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify(
            buildStatus({
              [platform]: {
                connected: true, accountName: "conta", configured: true, status: "active", statusReason: null,
                needsReconnect: false, missingScopes: [],
              },
            }),
          ),
        }),
      );
      await page.route(new RegExp(`/api/${platform}/`), (route) =>
        route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ error: "needs_reconnect", platform, reason: "expired" }),
        }),
      );
      await page.goto(`/${platform}`, { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId(`button-reconnect-${platform}`)).toHaveText(/Reconectar/, { timeout: 10_000 });
      await expect(page.getByTestId(`needs-reconnect-message-${platform}`)).toContainText(/expirou/);
      await expect(page.getByText("—")).toHaveCount(0);
    });
  }
});
