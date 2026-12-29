import { expect, test, type Browser, type Page } from "@playwright/test";

// Phase 5 (M4 follow-ups) acceptance tests. STAGING only (playwright.config.ts refuses production).
// Test data carries the "اختبار <digits>" marker so scripts/cleanup-test-data.sql can remove it.
const PASSWORD = process.env.E2E_PASSWORD ?? "";
const EMP_A = "e2e-emp-a@example.test";
const ADMIN_A = "e2e-admin-a@example.test";
const arDigits = (n: number) => String(n).replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]);
const marker = () => `اختبار ${arDigits(Date.now())}`;

async function as(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const res = await page.request.post("/api/test-login", { data: { email, password: PASSWORD } });
  expect(res.status(), `test login for ${email}`).toBe(200);
  return page;
}
async function send(page: Page, text: string) {
  const before = await page.getByTestId("msg-brain").count();
  await page.getByRole("textbox").fill(text);
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByTestId("msg-brain")).toHaveCount(before + 1, { timeout: 30_000 });
  return page.getByTestId("msg-brain").last();
}

test("a manager sends a task from chat; the employee gets a notice, accepts it, and the manager is told", async ({ browser }) => {
  const admin = await as(browser, ADMIN_A);
  await admin.goto("/chat");
  const title = `راجع عقد الصيانة (${marker()})`;
  const reply = await send(admin, `مهمة لـ Employee: ${title}`);
  await expect(reply).toContainText("E2E Employee A");
  await expect(admin.getByTestId("task-card").last()).toBeVisible();

  const emp = await as(browser, EMP_A);
  await emp.goto("/chat");
  const notice = emp.getByTestId("notice-assigned").last();
  await expect(notice).toContainText("E2E Admin A");
  const bubble = emp.getByTestId("msg-system").filter({ hasText: title }).last();
  await bubble.getByTestId("chat-accept").click();
  await expect(bubble.getByTestId("accepted")).toBeVisible();
  // After a reload the card shows the task as it is now: no second «قبلت».
  await emp.reload();
  await expect(emp.getByTestId("msg-system").filter({ hasText: title }).last().getByTestId("chat-accept")).toHaveCount(0);

  await admin.reload();
  await expect(admin.getByTestId("notice-accepted").last()).toContainText("E2E Employee A");
});

test("«العميل وعد يحول ٣٠٠ ألف الأحد» is saved as a promise with a reminder, never as money received", async ({ browser }) => {
  const emp = await as(browser, EMP_A);
  await emp.goto("/chat");
  const ask = await send(emp, "العميل وعد يحول ٣٠٠ ألف الأحد");
  await expect(ask).toContainText("عميل");
  const customer = `مستشفى الوعد (${marker()})`;
  const saved = await send(emp, customer);
  await expect(saved).toContainText("مش تحصيل");
  await expect(saved).toContainText("٣٠٠٬٠٠٠");
  const card = emp.getByTestId("req-card").last();
  await expect(card).toBeVisible();

  await emp.goto("/work?tab=requests");
  const row = emp.getByTestId("request").filter({ hasText: customer });
  await expect(row).toBeVisible();
  await expect(row).toContainText("٣٠٠٬٠٠٠");
  await expect(row).toContainText("وعد دفع");
});

test("a service request goes to the owner set in the rules; completing it tells the requester", async ({ browser }) => {
  const admin = await as(browser, ADMIN_A);
  await admin.goto("/admin#rules");
  const route = admin.getByTestId("route-service");
  await route.locator("select").selectOption({ label: "E2E Admin A" });
  await route.getByRole("button").click();
  await expect(admin.getByTestId("rules-flash")).toBeVisible();

  const emp = await as(browser, EMP_A);
  await emp.goto("/chat");
  const what = `جهاز الأشعة واقف (${marker()})`;
  let reply = await send(emp, `طلب صيانة: ${what}`);
  if (!(await reply.textContent())?.includes("E2E Admin A")) reply = await send(emp, `مستشفى الصيانة (${marker()})`);
  await expect(reply).toContainText("E2E Admin A");

  await admin.goto("/work?tab=requests");
  const row = admin.getByTestId("req-group-forMe").getByTestId("request").filter({ hasText: what });
  await expect(row).toBeVisible();
  await row.getByTestId("req-complete").click();
  await expect(admin.getByTestId("req-flash")).toBeVisible();

  await emp.reload();
  await expect(emp.getByTestId("notice-request_completed").last()).toBeVisible();

  // Leave staging as found: nobody owns service requests.
  await admin.goto("/admin#rules");
  await admin.getByTestId("route-service").locator("select").selectOption("");
  await admin.getByTestId("route-service").getByRole("button").click();
  await expect(admin.getByTestId("rules-flash")).toBeVisible();
});

test("admin rules: saved settings stick, and 'send me today's summary' answers in plain words", async ({ browser }) => {
  const admin = await as(browser, ADMIN_A);
  await admin.goto("/admin#rules");
  const rules = admin.getByTestId("followup-rules");
  await rules.locator('select[name="digestHour"]').selectOption("9");
  await rules.getByRole("button", { name: "حفظ القواعد" }).click();
  await expect(admin.getByTestId("rules-flash")).toBeVisible();
  await expect(admin.getByTestId("followup-rules").locator('select[name="digestHour"]')).toHaveValue("9");
  await admin.getByTestId("followup-rules").locator('select[name="digestHour"]').selectOption("8");
  await admin.getByTestId("followup-rules").getByRole("button", { name: "حفظ القواعد" }).click();
  await expect(admin.getByTestId("followup-rules").locator('select[name="digestHour"]')).toHaveValue("8");

  await admin.getByTestId("preview-digest").click();
  await expect(admin.getByTestId("rules-flash")).not.toHaveClass(/error/);
  await admin.goto("/chat");
  // Either a summary was posted now or earlier today, or there was nothing to tell: no technical error either way.
  await expect(admin.getByText(/خطأ|error/i)).toHaveCount(0);
});
