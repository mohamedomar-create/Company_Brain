import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const arDigits = (n: number) => String(n).replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]);
// Runs against STAGING only (playwright.config.ts refuses production). Data it creates is removed by
// scripts/cleanup-test-data.sql (notes carry the "(اختبار <digits>)" marker; accounts are @example.test).
const PASSWORD = process.env.E2E_PASSWORD ?? "";
const EMP_A = "e2e-emp-a@example.test";
const ADMIN_A = "e2e-admin-a@example.test";

async function login(request: APIRequestContext, email: string) {
  const res = await request.post("/api/test-login", { data: { email, password: PASSWORD } });
  expect(res.status(), `test login for ${email}`).toBe(200);
}
async function send(page: Page, text: string) {
  await page.getByRole("textbox").fill(text);
  await page.getByRole("button", { name: /^(إرسال|Send)$/ }).click();
}
const lastBrain = (page: Page) => page.getByTestId("msg-brain").last();

test("«مش ٤٥ يوم، هي ٣٠» corrects the note just saved to 30, with before and after", async ({ page }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/chat");
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await send(page, `سجل معلومة: ${marker} مستشفى الأمل بتدفع بعد 45 يوم من التوريد`);
  await expect(page.getByTestId("msg-brain").filter({ hasText: marker })).toContainText("الأدمن يسجلها بتتنشر");
  const before = await page.getByTestId("msg-brain").count();
  await send(page, "مش 45 يوم، هي 30");
  await expect(page.getByTestId("msg-brain")).toHaveCount(before + 1);
  const reply = lastBrain(page);
  await expect(reply).toContainText("صححت المعلومة");
  await expect(reply).toContainText(`بعد: ${marker} مستشفى الأمل بتدفع بعد ٣٠ يوم من التوريد`);

  await page.goto(`/knowledge?q=${encodeURIComponent(marker)}`);
  const mine = page.getByRole("link").filter({ hasText: marker });
  await expect(mine).toHaveCount(1); // one current version only
  await expect(mine).toContainText(/بعد (30|٣٠) يوم/);
});

test("a title-only correction is impossible: the text is the fact, before/after side by side", async ({ page }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/chat");
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await send(page, `سجل معلومة: شركة النور بتستلم يوم الأحد ${marker}`);
  await expect(page.getByTestId("msg-brain").filter({ hasText: marker })).toBeVisible();
  await page.goto(`/knowledge?q=${encodeURIComponent(marker)}`);
  await page.getByRole("link", { name: /شركة النور/ }).first().click();
  await expect(page.locator('input[name="title"]')).toHaveCount(0);
  // Phase 4: one "Correct" button opens the before/after editor.
  await page.getByTestId("correct").locator("summary").click();
  await expect(page.getByTestId("correct-before")).toContainText("يوم الأحد");
  const save = page.getByRole("button", { name: "حفظ التصحيح" });
  await expect(save).toBeDisabled();
  await page.locator('textarea[name="content"]').fill(`شركة النور بتستلم يوم الاتنين ${marker}`);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole("heading", { level: 1, name: /يوم الاتنين/ })).toBeVisible();
});

test("with the assistant off: replies stay Arabic, Settings shows the failures and the reason", async ({ page }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/chat");
  await send(page, "dpc");
  await expect(lastBrain(page)).toContainText(/[\u0600-\u06FF]/);
  await expect(lastBrain(page)).not.toContainText(/unavailable|Nothing is recorded/);
  await page.goto("/admin");
  const status = page.getByTestId("assistant-status");
  await expect(status).toContainText("واقف");
  await expect(status).toContainText("مش متوصل بمزود ذكاء اصطناعي");
  await expect(status).toContainText("AI_API_KEY");
  await expect(status).toContainText("مرات ماقدرش يرد");
  await expect(page.getByTestId("assistant-banner")).toBeVisible();
  await expect(page.getByTestId("publish-rule")).toContainText("بتتنشر للشركة على طول");
});

test("the review count is the same on the dashboard and the Knowledge page", async ({ page, browser }) => {
  const ctx = await browser.newContext();
  const emp = await ctx.newPage();
  await login(emp.request, EMP_A);
  await emp.goto("/chat");
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await send(emp, `سجل معلومة: مسودة للمراجعة ${marker}`);
  await expect(emp.getByTestId("msg-brain").filter({ hasText: marker })).toContainText("الموظف يسجلها بتفضل مسودة");
  await ctx.close();

  await login(page.request, ADMIN_A);
  await page.goto("/dashboard");
  const dash = (await page.getByTestId("review-count").first().textContent())?.trim();
  await page.goto("/knowledge");
  const know = (await page.getByTestId("review-count").first().textContent())?.trim();
  const latin = (v?: string) => Number((v ?? "").replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))));
  expect(dash, "Arabic mode shows Arabic digits").toMatch(/^[٠-٩]+$/);
  expect(latin(dash)).toBeGreaterThanOrEqual(1);
  expect(know).toBe(dash);
});

test("at 375px every Phase 1 page is right-to-left with no sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page.request, ADMIN_A);
  for (const path of ["/chat", "/knowledge", "/dashboard", "/admin"]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});
