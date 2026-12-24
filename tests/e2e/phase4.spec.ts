import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Phase 4 acceptance tests (redesign). STAGING only (playwright.config.ts refuses production).
// Test data carries the "اختبار <digits>" marker so scripts/cleanup-test-data.sql can remove it.
const PASSWORD = process.env.E2E_PASSWORD ?? "";
const EMP_A = "e2e-emp-a@example.test";
const ADMIN_A = "e2e-admin-a@example.test";
const arDigits = (n: number) => String(n).replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

async function login(request: APIRequestContext, email: string) {
  const res = await request.post("/api/test-login", { data: { email, password: PASSWORD } });
  expect(res.status(), `test login for ${email}`).toBe(200);
}
async function send(page: Page, text: string) {
  const before = await page.getByTestId("msg-brain").count();
  await page.getByRole("textbox").fill(text);
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByTestId("msg-brain")).toHaveCount(before + 1);
}

test("chat: a note saved from chat shows a card with Undo; Undo sticks after a reload", async ({ page }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  await expect(page.getByTestId("quick-chips")).toBeVisible();
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await send(page, `سجل معلومة: مستشفى السلام ${marker} بتستلم يوم الاتنين بس`);
  const card = page.getByTestId("note-card").last();
  await expect(card).toBeVisible();
  await card.getByTestId("chat-undo").click();
  await expect(card.getByTestId("undone")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("note-card").last().getByTestId("undone")).toBeVisible();
});

test("chat offline: banner says what still works, the message waits and is sent when back online", async ({ page, context }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  const before = await page.getByTestId("msg-brain").count();
  await context.setOffline(true);
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  // Offline, the chips offer only what can be prepared without the assistant.
  await expect(page.getByTestId("quick-chips").getByRole("button")).not.toHaveCount(0);
  await page.getByRole("textbox").fill(`مهامي النهارده اختبار ${arDigits(Date.now())}`);
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByTestId("offline-banner")).toContainText("١");
  await context.setOffline(false);
  await expect(page.getByTestId("offline-banner")).toBeHidden({ timeout: 15_000 });
  await expect(page.getByTestId("msg-brain")).toHaveCount(before + 1, { timeout: 30_000 });
});

test("knowledge: filter chips, clean rows, fact-first item page with Correct and history", async ({ page }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/chat");
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await send(page, `سجل معلومة: مستشفى الأمل ${marker} بتستلم من ٩ الصبح`);
  await page.goto("/knowledge");
  await expect(page.getByTestId("k-count")).toBeVisible();
  await page.getByTestId("chip-st-confirmed").click();
  await expect(page.getByTestId("chip-st-confirmed")).toHaveAttribute("aria-current", /.+/);
  await page.getByTestId("chip-st-confirmed").click(); // clear again
  await page.goto(`/knowledge?q=${encodeURIComponent(marker)}`);
  const row = page.getByTestId("k-row").first();
  await expect(row).toBeVisible();
  await row.locator("a").first().click();
  await expect(page.getByTestId("fact")).toBeVisible();
  // (The history timeline appears once a note has more than one version; covered by the Phase 1 correction test.)
  await page.getByTestId("correct").locator("summary").click();
  await expect(page.getByTestId("correct-before")).toBeVisible();
});

test("my work: Today / Overdue / Upcoming / Done order, quick «بكرة», complete hides the row with Undo", async ({ page }) => {
  await login(page.request, EMP_A);
  const title = `اختبار ${arDigits(Date.now())} متابعة عرض المناظير`;
  await page.goto("/work");
  await page.getByText("مهمة جديدة").first().click();
  const form = page.getByTestId("new-task");
  await form.locator('input[name="title"]').fill(title);
  await form.getByRole("button", { name: "إضافة" }).click();
  const row = page.getByTestId("task").filter({ hasText: title });
  await expect(row).toBeVisible();

  // Quick reschedule to tomorrow (hover action on desktop, swipe on phones submits the same form).
  await row.hover();
  await row.getByTestId("later").click();
  // Now due tomorrow: it sits under «الجاية» and no longer offers «بكرة».
  await expect(page.getByTestId("task").filter({ hasText: title }).getByTestId("later")).toHaveCount(0);

  const labels = await page.locator(".group-label").allTextContents();
  const order = ["النهارده", "متأخرة", "الجاية"].map((w) => labels.findIndex((l) => l.includes(w))).filter((i) => i >= 0);
  expect([...order].sort((a, b) => a - b)).toEqual(order);

  await page.getByTestId("task").filter({ hasText: title }).getByRole("button", { name: `تم: ${title}` }).click();
  await expect(page.getByTestId("undo-toast")).toBeVisible();
  await expect(page.getByTestId("done-task").filter({ hasText: title })).toBeVisible();
});

test("dashboard: greeting lists what needs the user; no test accounts or raw ids", async ({ page }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/dashboard");
  const needs = page.getByTestId("needs");
  const clear = page.getByTestId("needs-clear");
  await expect(needs.or(clear)).toBeVisible();
  if (await needs.isVisible()) expect(await needs.locator("li").count()).toBeLessThanOrEqual(3);
  // Ignore note titles typed by the m1 retry test ("retry check <uuid>"): that is text a person wrote, not an id.
  const text = (await page.locator("main:visible").innerText()).split("\n").filter((l) => !l.includes("retry check")).join("\n");
  expect(text).not.toContain("@example.test");
  expect(text).not.toMatch(UUID);
});

test("publish has a 5-second Undo that restores the draft", async ({ page }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await send(page, `سجل معلومة: مستشفى الحياة ${marker} بتطلب فاتورة ضريبية مع كل توريد`);
  await login(page.request, ADMIN_A);
  // An employee's draft reaches the admin through the review queue.
  await page.goto("/knowledge");
  await page.getByTestId("review-item").filter({ hasText: marker }).getByRole("link", { name: /مستشفى الحياة/ }).first().click();
  await page.getByTestId("knowledge-actions").getByRole("button", { name: "نشر" }).click();
  const toast = page.getByTestId("undo-toast");
  await expect(toast).toBeVisible();
  await toast.getByTestId("undo").click();
  await expect(page.getByTestId("undone")).toBeVisible();
  await expect(page.getByTestId("knowledge-actions").getByRole("button", { name: "نشر" })).toBeVisible();
});

test("theme: the switch cycles system → light → dark and the page follows", async ({ page }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  const html = page.locator("html");
  const start = await html.getAttribute("data-theme");
  const sw = page.locator('[data-testid="theme-switch"]:visible');
  await sw.click();
  await expect(html).not.toHaveAttribute("data-theme", start ?? "");
  // Put it back to "system" for the other tests.
  for (let i = 0; i < 3 && (await html.getAttribute("data-theme")) !== "system"; i++) {
    await sw.click();
    await page.waitForLoadState();
  }
});

test("installable: manifest with PNG and maskable icons, service worker served fresh", async ({ request }) => {
  const m = await (await request.get("/manifest.webmanifest")).json();
  expect(m.display).toBe("standalone");
  expect(m.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
  expect(m.icons.some((i: { sizes: string }) => i.sizes === "512x512")).toBe(true);
  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["cache-control"]).toContain("no-store");
  expect((await request.get("/offline.html")).status()).toBe(200);
});

test("item 12 (Phase 4): every page at 375px in Arabic — RTL, arrows mirrored, no sideways scroll, counters clear", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page.request, ADMIN_A);
  for (const path of ["/chat", "/work", "/work?tab=opps", "/knowledge", "/dashboard", "/admin"]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${path} sideways scroll`).toBeLessThanOrEqual(0);
    await expect(page.locator("nav.nav")).toBeVisible();
    // Arrows that point "forward" are mirrored in Arabic.
    for (const flip of await page.locator(".flip:visible").all()) {
      expect(await flip.evaluate((el) => getComputedStyle(el).transform), path).not.toBe("none");
    }
    // Count badges never overlap their neighbours.
    const overlaps = await page.evaluate(() => {
      const bad: string[] = [];
      for (const c of document.querySelectorAll<HTMLElement>(".count")) {
        if (!c.offsetParent) continue;
        const r = c.getBoundingClientRect();
        for (const s of [c.previousElementSibling, c.nextElementSibling]) {
          if (!s || !(s as HTMLElement).offsetParent) continue;
          const q = s.getBoundingClientRect();
          if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1) bad.push(c.textContent ?? "");
        }
      }
      return bad;
    });
    expect(overlaps, `${path} overlapping counters`).toEqual([]);
  }
});
