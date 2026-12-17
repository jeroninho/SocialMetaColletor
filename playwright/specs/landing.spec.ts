import { test, expect, type Page } from "@playwright/test";

const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
];
const PHONES = [
  { width: 375, height: 812 },
  { width: 360, height: 780 },
];

async function openLanding(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("h1")).toHaveText(/números reais ou nada\./);
  await page.evaluate(() => document.fonts.ready);
}

test.describe("Landing: nav, hero and motif", () => {
  for (const vp of [...WIDTHS, ...PHONES]) {
    test(`h1 fits in two lines at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      const lines = await page.locator("h1").evaluate((el) => {
        const lh = parseFloat(getComputedStyle(el).lineHeight);
        return el.getBoundingClientRect().height / lh;
      });
      expect(lines).toBeLessThanOrEqual(2.02);
      if (vp.width <= 390) {
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw).toBeLessThanOrEqual(vp.width);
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

  for (const vp of [WIDTHS[0], WIDTHS[2]]) {
    test(`with reduced motion nothing under main is transparent after scrolling (${vp.width}px)`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize(vp);
      await openLanding(page);
      await page.evaluate(async () => {
        const step = Math.max(200, Math.floor(window.innerHeight / 2));
        for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
          window.scrollTo({ top: y, behavior: "instant" });
          await new Promise((r) => setTimeout(r, 30));
        }
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
        await new Promise((r) => setTimeout(r, 150));
      });
      const report = await page.evaluate(() => {
        const els = [...document.querySelectorAll("main, main *, footer, footer *")];
        const ui = document.querySelectorAll("main [data-ui]").length;
        const notOpaque = els
          .filter((el) => getComputedStyle(el).opacity !== "1")
          .map((el) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 50)} = ${getComputedStyle(el).opacity}`);
        return { count: els.length, ui, sections: document.querySelectorAll("main section").length, notOpaque };
      });
      expect(report.sections).toBeGreaterThanOrEqual(4);
      expect(report.ui).toBeGreaterThanOrEqual(2);
      expect(report.notOpaque).toEqual([]);
    });
  }

  test("the nav hover pill follows focus and clears when focus leaves the list", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    await page.mouse.move(700, 600); // pointer away from the bar
    const nav = page.getByRole("navigation", { name: "Principal" });
    const pill = nav.locator("li > span[aria-hidden]");
    await nav.getByRole("link", { name: "Contato", exact: true }).focus();
    await expect(pill).toHaveCount(1);
    await page.keyboard.press("Tab"); // past the list, onto "Entrar"
    await expect(nav.getByRole("link", { name: "Entrar", exact: true })).toBeFocused();
    await expect(pill).toHaveCount(0);
  });

  test("primary buttons show a visible focus ring on white and on the #111 bar", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const ring = async (name: string, scope: ReturnType<Page["locator"]>) => {
      const link = scope.getByRole("link", { name, exact: true });
      const rest = await link.evaluate((el) => getComputedStyle(el).outlineStyle);
      await link.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(link).toBeFocused();
      const focused = await link.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { style: cs.outlineStyle, width: cs.outlineWidth, color: cs.outlineColor };
      });
      return { rest, focused };
    };
    const onWhite = await ring("Criar conta", page.locator("main"));
    expect(onWhite.rest).toBe("none");
    expect(onWhite.focused).toEqual({ style: "solid", width: "2px", color: "rgb(17, 17, 17)" });
    const onBar = await ring("Entrar", page.getByRole("navigation", { name: "Principal" }));
    expect(onBar.rest).toBe("none");
    expect(onBar.focused).toEqual({ style: "solid", width: "2px", color: "rgb(255, 255, 255)" });
  });

  for (const vp of [WIDTHS[0], WIDTHS[2]]) {
    test(`no gradients and no resting shadows outside [data-ui] at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      await page.mouse.move(0, 0);
      // Poll until hover/entry transitions settle instead of sleeping a fixed time.
      const offenders = () => page.evaluate(() => {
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
      await expect.poll(offenders, { timeout: 5_000 }).toEqual([]);
    });
  }
});

/** Rola a página inteira para disparar as entradas `whileInView`. */
async function scrollThrough(page: Page) {
  await page.evaluate(async () => {
    const step = Math.max(200, Math.floor(window.innerHeight / 2));
    for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
      window.scrollTo({ top: y, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 40));
    }
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    await new Promise((r) => setTimeout(r, 1200));
  });
}

/** Rola para baixo com a roda, esperando cada passo mover a página (sem pausas fixas). */
async function wheelDown(page: Page, steps = 6, dy = 400) {
  for (let i = 0; i < steps; i++) {
    const atBottom = () =>
      Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1;
    if (await page.evaluate(atBottom)) break;
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, dy);
    // Sucesso se a página moveu OU já chegou ao fim (onde scrollY não cresce mais).
    await page.waitForFunction(
      (b) =>
        window.scrollY > b ||
        Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1,
      before,
    );
  }
}

const FEATURES = [
  "Workspaces por cliente",
  "Papéis e convites",
  "Comparador",
  "Alertas e agendamentos",
  "Métricas honestas",
];

test.describe("Landing: features, how it works and the band", () => {
  test("#produto has the five features, each illustrated, and no code blocks", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const produto = page.locator("#produto");
    for (const name of FEATURES) {
      await expect(produto.getByRole("heading", { name, exact: true })).toHaveCount(1);
    }
    await expect(page.locator("#produto pre, #produto code")).toHaveCount(0);
    // Cada item tem a sua ilustração: um trecho de interface mascarado no "—".
    await expect(produto.locator("[data-feature]")).toHaveCount(5);
    for (const item of await produto.locator("[data-feature]").all()) {
      await expect(item.locator("[data-ui]").first()).toBeAttached();
    }
  });

  test("#como-funciona shows the three steps with no visible numbering", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const how = page.locator("#como-funciona");
    await how.scrollIntoViewIfNeeded();
    await expect(how.getByText(/crie o workspace/i).first()).toBeVisible();
    await expect(how.getByText(/conecte as redes/i).first()).toBeVisible();
    await expect(how.getByText(/convide a equipe/i).first()).toBeVisible();
    const text = await how.evaluate((el) => (el as HTMLElement).innerText);
    expect(text).not.toMatch(/\b0?[1-3]\b[.)]?\s/);
    // Uma <ol> é permitida, desde que os números não apareçam.
    const markers = await how.evaluate((el) =>
      [...el.querySelectorAll("li")].map((li) => getComputedStyle(li).listStyleType),
    );
    for (const m of markers) expect(m).toBe("none");
  });

  test("the page order is hero, produto, band, como funciona, contato, footer", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const order = await page.evaluate(() => {
      const pick = ["#hero-title", "#produto", "[data-motif-band]", "#como-funciona", "#contato", "footer"];
      const els = pick.map((s) => document.querySelector(s));
      if (els.some((e) => !e)) return pick.filter((_, i) => !els[i]);
      return els.every((e, i) => i === 0 || !!(els[i - 1]!.compareDocumentPosition(e!) & Node.DOCUMENT_POSITION_FOLLOWING));
    });
    expect(order).toBe(true);
  });

  for (const vp of [WIDTHS[0], WIDTHS[2]]) {
    test(`the motif band is a full-width rounded blue bar at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      await scrollThrough(page);
      const band = page.locator("[data-motif-band] .motif").first();
      await expect(band).toBeVisible();
      const box = await band.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { w: r.width, h: r.height, radius: parseFloat(cs.borderTopLeftRadius), bg: cs.backgroundColor };
      });
      expect(box.w).toBeGreaterThanOrEqual(vp.width - 64);
      expect(box.h).toBeGreaterThanOrEqual(48);
      expect(box.radius).toBeGreaterThanOrEqual(box.h / 2);
      expect(box.bg).toBe("rgb(26, 75, 224)");
    });
  }

  test("at least four large [data-ui] illustrations (300×200) are visible at 1440px", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    await scrollThrough(page);
    const counts = await page.evaluate(() => {
      const all = [...document.querySelectorAll("main [data-ui]")].filter((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
      });
      const large = all.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width >= 300 && r.height >= 200;
      });
      return { visible: all.length, large: large.length };
    });
    expect(counts.visible).toBeGreaterThanOrEqual(4);
    expect(counts.large).toBeGreaterThanOrEqual(4);
  });

  for (const vp of [...WIDTHS, PHONES[1]]) {
    test(`section titles fit in two lines and nothing overflows at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      await scrollThrough(page);
      const titles = await page.evaluate(() =>
        [...document.querySelectorAll("#produto h2, #produto h3, #como-funciona h2, #como-funciona h3")].map((el) => {
          const lh = parseFloat(getComputedStyle(el).lineHeight);
          return { text: el.textContent, lines: Math.round((el.getBoundingClientRect().height / lh) * 100) / 100 };
        }),
      );
      expect(titles.length).toBeGreaterThanOrEqual(6);
      expect(titles.filter((t) => t.lines > 2.02)).toEqual([]);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw).toBeLessThanOrEqual(vp.width);
    });
  }

  test("running text in the new sections is at least 16px in full ink", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openLanding(page);
    await scrollThrough(page);
    const bad = await page.evaluate(() =>
      [...document.querySelectorAll("#produto p, #como-funciona p")]
        .filter((el) => !el.closest("[data-ui]"))
        .map((el) => {
          const cs = getComputedStyle(el);
          return { text: (el.textContent ?? "").slice(0, 40), size: parseFloat(cs.fontSize), color: cs.color };
        })
        .filter((p) => p.size < 16 || p.color !== "rgb(17, 17, 17)"),
    );
    expect(bad).toEqual([]);
  });

  test("smooth scrolling only applies without reduced motion", async ({ page }) => {
    await openLanding(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("smooth");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
  });

  for (const vp of WIDTHS) {
    test(`interface fragments inside an illustration never overlap at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      await scrollThrough(page);
      const overlaps = await page.evaluate(() => {
        const out: string[] = [];
        for (const f of document.querySelectorAll<HTMLElement>("[data-feature]")) {
          const stage = f.querySelector("[data-ui]")!;
          const frames = [...stage.querySelectorAll("[data-ui]")]
            .map((e) => e.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0);
          for (let i = 0; i < frames.length; i++)
            for (let j = i + 1; j < frames.length; j++) {
              const a = frames[i]!, b = frames[j]!;
              const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (ox > 1 && oy > 1) out.push(`${f.dataset.feature}: ${Math.round(ox)}x${Math.round(oy)}`);
            }
        }
        return out;
      });
      expect(overlaps).toEqual([]);
    });
  }

  test("the mobile dock hides while scrolling down and comes back on scroll-up", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openLanding(page);
    const dock = page.locator("[data-dock]");
    const nav = page.getByRole("navigation", { name: "Atalhos" });
    await expect(dock).toHaveAttribute("data-state", "shown");
    await expect(nav).toBeVisible();
    await wheelDown(page);
    await expect(dock).toHaveAttribute("data-state", "hidden");
    await expect(dock).toHaveAttribute("inert", "");
    await expect(nav).toBeHidden();
    // escondido: fora da tela, sem foco possível
    await expect.poll(() => dock.evaluate((el) => getComputedStyle(el).visibility)).toBe("hidden");
    await page.mouse.wheel(0, -300);
    await expect(dock).toHaveAttribute("data-state", "shown");
    await expect(dock).not.toHaveAttribute("inert", /.*/);
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link", { name: "Entrar" })).toBeVisible();
  });

  test("the mobile dock is visible again at the very end of the page", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openLanding(page);
    await wheelDown(page);
    await expect(page.locator("[data-dock]")).toHaveAttribute("data-state", "hidden");
    await page.mouse.wheel(0, 20000);
    await expect(page.locator("[data-dock]")).toHaveAttribute("data-state", "shown");
    await expect(page.getByRole("navigation", { name: "Atalhos" })).toBeVisible();
  });

  test("under reduced motion the dock still hides and shows, without travel", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await openLanding(page);
    const dock = page.locator("[data-dock]");
    await wheelDown(page);
    await expect(dock).toHaveAttribute("data-state", "hidden");
    const t = await dock.evaluate((el) => getComputedStyle(el).transform);
    expect(t === "none" || /matrix\(1, 0, 0, 1, 0, 0\)/.test(t)).toBe(true);
    await expect.poll(() => dock.evaluate((el) => getComputedStyle(el).visibility)).toBe("hidden");
    await page.mouse.wheel(0, -300);
    await expect(dock).toHaveAttribute("data-state", "shown");
    await expect(page.getByRole("navigation", { name: "Atalhos" })).toBeVisible();
  });
});

const CONTACT = { nome: "Zé & Cia", email: "ze@example.com", mensagem: "linha 1\nlinha 2" };
const MAILTO_PREFIX = "mailto:mateusjeronimoferreira@gmail.com?subject=";

/** As verificações do mailto, iguais para a função e para o link do formulário. */
function expectEncodedMailto(href: string) {
  expect(href.startsWith(MAILTO_PREFIX)).toBe(true);
  const query = href.slice("mailto:mateusjeronimoferreira@gmail.com?".length);
  // O único "&" cru é o separador entre subject e body.
  expect(query.split("&")).toHaveLength(2);
  const [subjectPart, bodyPart] = query.split("&") as [string, string];
  expect(subjectPart.startsWith("subject=")).toBe(true);
  expect(bodyPart.startsWith("body=")).toBe(true);
  const subject = decodeURIComponent(subjectPart.slice("subject=".length));
  const body = decodeURIComponent(bodyPart.slice("body=".length));
  expect(subject).toBe("Contato pelo site — Zé & Cia");
  expect(body).toContain("linha 1\nlinha 2");
  expect(body).toBe("Nome: Zé & Cia\nE-mail: ze@example.com\n\nlinha 1\nlinha 2");
  // Nada fica sem codificar: nem espaço, nem quebra de linha, nem acento.
  expect(query).not.toMatch(/[\s\u00c0-\uffff]/);
}

test.describe("Landing: contact and footer", () => {
  test("buildContactMailto encodes accents, & and line breaks (unit)", async () => {
    const { buildContactMailto } = await import("../../artifacts/social-meta-collector/src/lib/contact-mailto");
    expectEncodedMailto(buildContactMailto(CONTACT));
  });

  test("the contact form keeps the mailto link in sync with the fields", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const form = page.locator("#contato form");
    await form.getByLabel("Nome").fill(CONTACT.nome);
    await form.getByLabel("E-mail").fill(CONTACT.email);
    await form.getByLabel("Mensagem").fill(CONTACT.mensagem);
    const href = await page.locator("[data-testid=contact-mailto]").getAttribute("href");
    expectEncodedMailto(href ?? "");
  });

  test("the fields have real labels, are required and the e-mail is type=email", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const form = page.locator("#contato form");
    for (const name of ["Nome", "E-mail", "Mensagem"]) {
      await expect(form.getByLabel(name)).toHaveAttribute("required", "");
    }
    await expect(form.getByLabel("E-mail")).toHaveAttribute("type", "email");
    await expect(form.getByLabel("Mensagem")).toHaveJSProperty("tagName", "TEXTAREA");
  });

  test("submitting opens the mailto link, and only when the form is valid", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mailto: string[] }).__mailto = [];
      document.addEventListener(
        "click",
        (e) => {
          const a = (e.target as Element | null)?.closest?.("[data-testid=contact-mailto]");
          if (!a) return;
          e.preventDefault();
          (window as unknown as { __mailto: string[] }).__mailto.push((a as HTMLAnchorElement).getAttribute("href") ?? "");
        },
        true,
      );
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const form = page.locator("#contato form");
    const submit = form.locator("button[type=submit]");
    await submit.click();
    expect(await page.evaluate(() => (window as unknown as { __mailto: string[] }).__mailto)).toEqual([]);
    await form.getByLabel("Nome").fill(CONTACT.nome);
    await form.getByLabel("E-mail").fill(CONTACT.email);
    await form.getByLabel("Mensagem").fill(CONTACT.mensagem);
    await submit.click();
    const opened = await page.evaluate(() => (window as unknown as { __mailto: string[] }).__mailto);
    expect(opened).toHaveLength(1);
    expectEncodedMailto(opened[0]!);
    await expect(page).toHaveURL(/\/$/);
    // Sem backend: nada de "mensagem enviada".
    await expect(page.locator("#contato")).not.toContainText(/enviada|enviado com sucesso|obrigad/i);
  });

  test("the dither is flat #111 and #1a4be0 pixels, labelled and crisp", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    await page.locator("#contato").scrollIntoViewIfNeeded();
    const canvas = page.locator("#contato canvas");
    await expect(canvas).toHaveCount(1);
    await expect(canvas).toHaveAttribute("role", "img");
    await expect(canvas).toHaveAttribute("aria-label", /.+/);
    expect(await canvas.evaluate((el) => getComputedStyle(el).imageRendering)).toBe("pixelated");
    await expect.poll(() => canvas.evaluate((el) => (el as HTMLCanvasElement).width)).toBeGreaterThan(0);
    const colours = await canvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const data = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      const seen = new Map<string, number>();
      for (let i = 0; i < data.length; i += 4) {
        const key = data[i + 3] === 0 ? "transparent" : `${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      return [...seen.keys()].sort();
    });
    expect(colours.filter((k) => !["transparent", "17,17,17,255", "26,75,224,255"].includes(k))).toEqual([]);
    expect(colours).toContain("17,17,17,255");
    expect(colours).toContain("26,75,224,255");
  });

  test("the page ends with the footer: name at full width and the links", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const order = await page.evaluate(() => {
      const contato = document.querySelector("#contato");
      const footer = document.querySelector("footer");
      if (!contato || !footer) return "missing";
      return !!(contato.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(order).toBe(true);
    const footer = page.getByRole("contentinfo");
    const expected: Array<[string, string]> = [
      ["Produto", "#produto"],
      ["Como funciona", "#como-funciona"],
      ["Contato", "#contato"],
      ["Entrar", "/login"],
    ];
    for (const [name, href] of expected) {
      await expect(footer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
    }
  });

  const WIDE = [
    { width: 1680, height: 1050 },
    { width: 1920, height: 1080 },
  ];
  for (const vp of [WIDTHS[0], WIDTHS[1], WIDTHS[2], PHONES[1], ...WIDE]) {
    test(`the footer name runs the full width of its column without overflow at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      await scrollThrough(page);
      const box = await page.locator("[data-footer-name]").evaluate((el) => {
        const r = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const t = range.getBoundingClientRect();
        // A coluna do rodapé: o contêiner menos as margens laterais.
        const inner = el.closest("[data-footer-inner]")!;
        const ir = inner.getBoundingClientRect();
        const cs = getComputedStyle(inner);
        const colLeft = ir.left + parseFloat(cs.paddingLeft);
        const colRight = ir.right - parseFloat(cs.paddingRight);
        return {
          text: el.textContent,
          left: t.left,
          right: t.right,
          width: t.width,
          colLeft,
          colRight,
          lines: Math.round(r.height / parseFloat(getComputedStyle(el).lineHeight)),
        };
      });
      expect(box.text).toBe("SocialMetaCollector");
      expect(box.lines).toBe(1);
      // Nunca sai da coluna: nem cortado pela tela, nem entrando na margem.
      expect(box.left).toBeGreaterThanOrEqual(box.colLeft - 1);
      expect(box.right).toBeLessThanOrEqual(box.colRight + 1);
      // E ocupa a coluna inteira (a folga é o tracking negativo da última letra).
      expect(box.width).toBeGreaterThanOrEqual((box.colRight - box.colLeft) * 0.97);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw).toBeLessThanOrEqual(vp.width);
    });
  }

  test("the footer name and the hero share one size, also on wide screens", async ({ page }) => {
    for (const vp of [WIDTHS[0], ...WIDE]) {
      await page.setViewportSize(vp);
      await openLanding(page);
      const sizes = await page.evaluate(() => [
        getComputedStyle(document.querySelector("h1")!).fontSize,
        getComputedStyle(document.querySelector("[data-footer-name]")!).fontSize,
      ]);
      expect(sizes[0]).toBe(sizes[1]);
    }
  });

  test("each contact field shows a visible 2px focus ring and a 3:1 boundary", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const form = page.locator("#contato form");
    const lum = (rgb: string) => {
      const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map((v) => {
        const c = Number(v) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
      return (x + 0.05) / (y + 0.05);
    };
    const ground = await page.locator("#contato").evaluate((el) => getComputedStyle(el).backgroundColor);
    await form.getByLabel("Nome").focus();
    await page.keyboard.press("Shift+Tab");
    for (const name of ["Nome", "E-mail", "Mensagem"]) {
      await page.keyboard.press("Tab");
      const field = form.getByLabel(name);
      await expect(field).toBeFocused();
      const cs = await field.evaluate((el) => {
        const c = getComputedStyle(el);
        return { style: c.outlineStyle, width: c.outlineWidth, color: c.outlineColor, border: c.borderTopColor, borderWidth: c.borderTopWidth };
      });
      expect(cs.style).not.toBe("none");
      expect(cs.width).toBe("2px");
      expect(cs.color).toBe("rgb(17, 17, 17)");
      // O contorno do campo, em repouso ou não, tem 3:1 com o fundo da seção.
      expect(parseFloat(cs.borderWidth)).toBeGreaterThanOrEqual(1);
      expect(ratio(cs.border, ground)).toBeGreaterThanOrEqual(3);
    }
  });

  test("the address is a visible, wrapping mailto fallback and the note never claims success", async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("click", (e) => {
        if ((e.target as Element | null)?.closest?.("[data-testid=contact-mailto]")) e.preventDefault();
      }, true);
    });
    await page.setViewportSize({ width: 360, height: 780 });
    await openLanding(page);
    const contato = page.locator("#contato");
    const address = contato.getByRole("link", { name: "mateusjeronimoferreira@gmail.com" });
    await address.scrollIntoViewIfNeeded();
    await expect(address).toBeVisible();
    await expect(address).toHaveAttribute("href", "mailto:mateusjeronimoferreira@gmail.com");
    const right = await address.evaluate((el) => Math.max(...[...el.getClientRects()].map((r) => r.right)));
    expect(right).toBeLessThanOrEqual(360);
    await expect(contato).toContainText(/se ele não abrir/i);
    const form = contato.locator("form");
    await form.getByLabel("Nome").fill("Ana");
    await form.getByLabel("E-mail").fill("ana@example.com");
    await form.getByLabel("Mensagem").fill("Oi");
    await form.locator("button[type=submit]").click();
    await expect(contato).toContainText(/se o seu app de e-mail não abriu/i);
    await expect(contato).not.toContainText(/abrimos|enviad|sucesso/i);
    await expect(address).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });

  test("fitContactField and buildContactMailto keep the worst case under the mailto limit (unit)", async () => {
    const m = await import("../../artifacts/social-meta-collector/src/lib/contact-mailto");
    expect(m.MAILTO_MAX).toBeLessThanOrEqual(2000);
    // Uma metade de emoji solta não derruba o encodeURIComponent.
    expect(() => m.buildContactMailto({ nome: "\uD83D", email: "", mensagem: "x\uDE00" })).not.toThrow();
    let input = { nome: "", email: "", mensagem: "" };
    const put = (key: "nome" | "email" | "mensagem", text: string) => {
      const capped = (input[key] + text).slice(0, m.FIELD_MAX[key]);
      input = { ...input, [key]: m.fitContactField(input, key, capped) };
    };
    // O pior caso: 9 caracteres no link por caractere digitado ("€"), nome repetido no assunto e no corpo.
    put("nome", "€".repeat(500));
    put("email", "€".repeat(500));
    put("mensagem", "€".repeat(5000));
    expect(m.buildContactMailto(input).length).toBeLessThanOrEqual(m.MAILTO_MAX);
    expect(input.mensagem.length).toBeGreaterThanOrEqual(90);
    // Texto acentuado e emoji, colado de uma vez.
    input = { nome: "José Conceição", email: "jose@example.com", mensagem: "" };
    put("mensagem", "ação é ótimo 😀 ".repeat(400));
    expect(m.buildContactMailto(input).length).toBeLessThanOrEqual(m.MAILTO_MAX);
    expect(() => decodeURIComponent(m.buildContactMailto(input).split("body=")[1]!)).not.toThrow();
    // Um texto comum ainda tem espaço de verdade.
    input = { nome: "Ana", email: "ana@example.com", mensagem: "" };
    put("mensagem", "Uma mensagem comum, com acentuação e espaços. ".repeat(100));
    // Cerca de 1,6 caractere no link por caractere deste texto, com 400 guardados para nome e e-mail.
    expect(input.mensagem.length).toBeGreaterThanOrEqual(850);
    expect(m.buildContactMailto(input).length).toBeLessThanOrEqual(m.MAILTO_MAX);
    // Inserir no meio corta só o trecho colado, não o resto do texto.
    input = { nome: "Ana", email: "ana@example.com", mensagem: "começo fim" };
    const next = "começo " + "€".repeat(1000) + "fim";
    const fitted = m.fitContactField(input, "mensagem", next);
    expect(fitted.startsWith("começo ")).toBe(true);
    expect(fitted.endsWith("fim")).toBe(true);
  });

  test("a message filled to the cap first still leaves room to type a normal name and e-mail", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const form = page.locator("#contato form");
    const msg = form.getByLabel("Mensagem");
    await msg.focus();
    await page.keyboard.insertText("Uma mensagem comum, com acentuação e espaços. ".repeat(100));
    // A mensagem chegou ao teto dela: o link já está a poucos caracteres de 2000 menos a reserva de nome e e-mail.
    expect((await msg.inputValue()).length).toBeGreaterThan(500);
    const atCap = (await page.locator("[data-testid=contact-mailto]").getAttribute("href")) ?? "";
    expect(atCap.length).toBeGreaterThanOrEqual(2000 - 400 - 12);
    await form.getByLabel("Nome").pressSequentially("José da Conceição");
    await form.getByLabel("E-mail").pressSequentially("jose.conceicao@example.com");
    await expect(form.getByLabel("Nome")).toHaveValue("José da Conceição");
    await expect(form.getByLabel("E-mail")).toHaveValue("jose.conceicao@example.com");
    const href = (await page.locator("[data-testid=contact-mailto]").getAttribute("href")) ?? "";
    expect(href.length).toBeLessThanOrEqual(2000);
    expect(decodeURIComponent(href.split("body=")[1]!)).toContain("Nome: José da Conceição\nE-mail: jose.conceicao@example.com");
  });

  test("message-first worst case: long name and e-mail at their maxLength still fit after a full message (unit)", async () => {
    const m = await import("../../artifacts/social-meta-collector/src/lib/contact-mailto");
    let input = { nome: "", email: "", mensagem: "" };
    const put = (key: "nome" | "email" | "mensagem", text: string) => {
      const capped = (input[key] + text).slice(0, m.FIELD_MAX[key]);
      input = { ...input, [key]: m.fitContactField(input, key, capped) };
    };
    put("mensagem", "ação é ótimo 😀 ".repeat(400));
    put("nome", "Maria Aparecida dos Santos Conceição Ferreira de Albuquerque");
    put("email", "maria.aparecida.dos.santos.conceicao.ferreira@empresa-exemplo.com.br");
    expect(input.nome).toBe("Maria Aparecida dos Santos Conceição Ferreira de Albuquerque");
    expect(input.email).toBe("maria.aparecida.dos.santos.conceicao.ferreira@empresa-exemplo.com.br");
    expect(m.buildContactMailto(input).length).toBeLessThanOrEqual(m.MAILTO_MAX);
  });

  test("in the browser, the worst-case href stays under 2000 and the textarea has maxLength", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openLanding(page);
    const form = page.locator("#contato form");
    const msg = form.getByLabel("Mensagem");
    const max = Number(await msg.getAttribute("maxlength"));
    expect(max).toBeGreaterThanOrEqual(1000);
    expect(max).toBeLessThanOrEqual(1500);
    await form.getByLabel("Nome").focus();
    await page.keyboard.insertText("—".repeat(200));
    await form.getByLabel("E-mail").focus();
    await page.keyboard.insertText("ç".repeat(300));
    await msg.focus();
    await page.keyboard.insertText("€".repeat(3000));
    const href = (await page.locator("[data-testid=contact-mailto]").getAttribute("href")) ?? "";
    expect(href.length).toBeLessThanOrEqual(2000);
    // Mesmo com nome e e-mail no pior caso, sobra espaço guardado para a mensagem.
    expect((await msg.inputValue()).length).toBeGreaterThanOrEqual(90);
    await expect(page.getByTestId("contact-left")).toBeVisible();
    expect(await page.getByTestId("contact-left").evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBe(16);
    // Com texto comum, a dica mostra quanto ainda cabe.
    await form.getByLabel("Nome").fill("Ana");
    await form.getByLabel("E-mail").fill("ana@example.com");
    await msg.fill("Olá");
    await expect(page.getByTestId("contact-left")).toHaveText(/Ainda cabem cerca de \d+ caracteres\./);
  });

  for (const vp of [...WIDTHS, PHONES[1]]) {
    test(`contact and footer titles fit in two lines, text is 16px+ in full ink, and the page keeps five sizes at ${vp.width}px`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openLanding(page);
      await scrollThrough(page);
      const report = await page.evaluate(() => {
        const titles = [...document.querySelectorAll("#contato h2, #contato h3, footer h2, footer h3")].map((el) => {
          const lh = parseFloat(getComputedStyle(el).lineHeight);
          return { text: el.textContent, lines: Math.round((el.getBoundingClientRect().height / lh) * 100) / 100 };
        });
        const text = [...document.querySelectorAll("#contato p, #contato label, #contato input, #contato textarea")]
          .filter((el) => !el.closest("[data-ui]"))
          .map((el) => {
            const cs = getComputedStyle(el);
            return { text: (el.textContent ?? "").slice(0, 40), size: parseFloat(cs.fontSize), color: cs.color };
          })
          .filter((p) => p.size < 16 || p.color !== "rgb(17, 17, 17)");
        const sizes = new Set<number>();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const el = n.parentElement;
          if (!el || !(n.textContent ?? "").trim() || el.closest("[data-ui], [data-dock], script, style")) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          sizes.add(Math.round(parseFloat(getComputedStyle(el).fontSize)));
        }
        return { titles, text, sizes: [...sizes].sort((a, b) => a - b) };
      });
      expect(report.titles.length).toBeGreaterThanOrEqual(1);
      expect(report.titles.filter((t) => t.lines > 2.02)).toEqual([]);
      expect(report.text).toEqual([]);
      expect(report.sizes.length, report.sizes.join(", ")).toBeLessThanOrEqual(5);
    });
  }

  test("at the very end on a phone, the dock never covers the footer's last content", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openLanding(page);
    await scrollThrough(page);
    await page.mouse.wheel(0, 20000);
    await expect(page.locator("[data-dock]")).toHaveAttribute("data-state", "shown");
    // Wait for the dock's return travel to finish (transform back to identity, fully opaque).
    await expect
      .poll(() =>
        page.evaluate(() => {
          const cs = getComputedStyle(document.querySelector("[data-dock]")!);
          return { opacity: cs.opacity, at: cs.transform === "none" || cs.transform === "matrix(1, 0, 0, 1, 0, 0)" };
        }),
      )
      .toEqual({ opacity: "1", at: true });
    const hit = await page.evaluate(() => {
      const dock = document.querySelector("[data-dock] nav")!.getBoundingClientRect();
      const footer = document.querySelector("footer")!;
      const items = [...footer.querySelectorAll("a, p, [data-footer-name]")].map((el) => {
        const r = el.getBoundingClientRect();
        const overlap = Math.min(r.bottom, dock.bottom) - Math.max(r.top, dock.top) > 0 && Math.min(r.right, dock.right) - Math.max(r.left, dock.left) > 0;
        return { text: (el.textContent ?? "").slice(0, 30), overlap };
      });
      return items.filter((i) => i.overlap).map((i) => i.text);
    });
    expect(hit).toEqual([]);
  });
});
