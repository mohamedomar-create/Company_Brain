import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const arDigits = (n: number) => String(n).replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]);
const PASSWORD = process.env.E2E_PASSWORD ?? "";
const EMP_A = "e2e-emp-a@example.test";
const ADMIN_A = "e2e-admin-a@example.test";
const ADMIN_B = "e2e-admin-b@example.test";

async function login(request: APIRequestContext, email: string) {
  const res = await request.post("/api/test-login", { data: { email, password: PASSWORD } });
  expect(res.status(), `test login for ${email}`).toBe(200);
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox").fill(text);
  await page.getByRole("button", { name: /^(إرسال|Send)$/ }).click();
}

test.beforeAll(() => {
  expect(PASSWORD, "E2E_PASSWORD missing (see README → Testing)").not.toBe("");
});

test("signed-out visitors land on an Arabic RTL login page", async ({ page }) => {
  await page.goto("/chat");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("button", { name: "ابعت الكود" })).toBeVisible();
});

test("employee saves a note, reloads, and sees it persisted", async ({ page }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  const marker = `اختبار ${arDigits(Date.now())}`;
  await send(page, `سجل معلومة: مستشفى النيل بتفضل التوريد الأحد (${marker})`);
  const reply = page.getByTestId("msg-brain").filter({ hasText: marker });
  await expect(reply).toContainText("حفظت المعلومة دي كمسودة");
  await expect(reply.locator(".card")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("msg-user").filter({ hasText: marker })).toHaveCount(1);
  await expect(page.getByTestId("msg-brain").filter({ hasText: marker })).toHaveCount(1);
});

test("without an AI key, free text gets a clear manual-mode reply (no fake answer)", async ({ page }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  const marker = `${arDigits(Date.now())}`;
  await send(page, `ازيك؟ ${marker}`);
  const lastBrain = page.getByTestId("msg-brain").last();
  await expect(lastBrain).toContainText(/المساعد الذكي مش متاح دلوقتي|مفيش معلومة مسجلة/);
});

test("retrying the same message never creates duplicates", async ({ page }) => {
  await login(page.request, EMP_A);
  const clientKey = "a" + crypto.randomUUID().slice(1); // starts with a letter, so its digits stay Latin in replies
  const text = `سجل معلومة: retry check ${clientKey}`;
  const results = [];
  for (let i = 0; i < 3; i++) {
    const r = await page.request.post("/api/chat", { data: { clientKey, text } });
    expect(r.ok()).toBe(true);
    results.push(await r.json());
  }
  expect(new Set(results.map((r) => r.messageId)).size).toBe(1);
  expect(results.map((r) => r.duplicate)).toEqual([false, true, true]);
  await page.goto("/chat");
  await expect(page.getByTestId("msg-user").filter({ hasText: clientKey })).toHaveCount(1);
  await expect(page.getByTestId("msg-brain").filter({ hasText: clientKey.slice(0, 8) })).toHaveCount(1);
});

test("a message typed while offline survives a reload and is sent by itself when back online", async ({ page, context }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  const marker = `offline ${arDigits(Date.now())}`;
  // The service worker keeps a copy of pages opened while it is active: open the chat once with it running.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await context.setOffline(true);
  await page.getByRole("textbox").fill(`سجل معلومة: ${marker}`);
  await page.getByRole("textbox").press("Enter");
  // Phase 4: it waits on the device, visibly, instead of failing.
  await expect(page.getByTestId("msg-user").filter({ hasText: marker })).toContainText("هتتبعت لما النت يرجع");
  // Reload while still offline: the service worker serves the saved chat page and the message is still there.
  await page.reload();
  await expect(page.getByTestId("msg-user").filter({ hasText: marker })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByTestId("msg-brain").filter({ hasText: marker })).toHaveCount(1, { timeout: 20_000 });
  await page.reload();
  await expect(page.getByTestId("msg-user").filter({ hasText: marker })).toHaveCount(1);
});

test("another workspace cannot see these messages", async ({ page }) => {
  await login(page.request, ADMIN_B);
  await page.goto("/chat");
  await expect(page.getByText("مستشفى النيل بتفضل التوريد")).toHaveCount(0);
  const r = await page.request.get("/api/chat");
  expect(r.status()).toBe(405); // no read endpoint exists besides RLS-filtered pages
});

test("language switch flips to English LTR", async ({ page }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  await page.getByRole("button", { name: "English" }).click();
  try {
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await page.getByRole("textbox").fill("hello");
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  } finally {
    // Always switch back: the language is saved on the account, and the other tests expect Arabic.
    await page.getByRole("button", { name: "عربي" }).click();
  }
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
});

test("settings are admin-only and show the AI budget", async ({ page, browser }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "ميزانية الذكاء الاصطناعي (الشهر ده)" })).toBeVisible();
  await expect(page.getByText(/E2E Employee A · /)).toBeVisible();

  const ctx = await browser.newContext();
  const emp = await ctx.newPage();
  await login(emp.request, EMP_A);
  await emp.goto("/admin");
  await expect(emp).toHaveURL(/\/chat$/);
  await expect(emp.getByRole("link", { name: "الإعدادات" })).toHaveCount(0);
  await ctx.close();
});

test("fits a 360px-wide phone without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await login(page.request, EMP_A);
  await page.goto("/chat");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // Every header control must be fully on screen (not clipped).
  for (const name of ["المحادثة", "English", "خروج"]) {
    const box = await page.getByRole(name === "المحادثة" ? "link" : "button", { name }).boundingBox();
    expect(box, name).not.toBeNull();
    expect(box!.x, name).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, name).toBeLessThanOrEqual(360);
  }
});
