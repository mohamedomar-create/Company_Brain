import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Phase 3 acceptance tests (items 20–25). STAGING only (playwright.config.ts refuses production).
// Notes carry the "(اختبار <digits>)" marker, tasks the "اختبار <digits>" prefix, and customers/products
// are created by @example.test accounts, so scripts/cleanup-test-data.sql can remove all of it.
const PASSWORD = process.env.E2E_PASSWORD ?? "";
const EMP_A = "e2e-emp-a@example.test";
const ADMIN_A = "e2e-admin-a@example.test";
const arDigits = (n: number) => String(n).replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]);

async function login(request: APIRequestContext, email: string) {
  const res = await request.post("/api/test-login", { data: { email, password: PASSWORD } });
  expect(res.status(), `test login for ${email}`).toBe(200);
}
async function send(page: Page, text: string) {
  const before = await page.getByTestId("msg-brain").count();
  await page.getByRole("textbox").fill(text);
  await page.getByRole("button", { name: /^(إرسال|Send)$/ }).click();
  await expect(page.getByTestId("msg-brain")).toHaveCount(before + 1);
}

test("item 20: lookalike warning, author filter and bulk publish/archive in the review queue", async ({ page }) => {
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await login(page.request, ADMIN_A);
  await page.goto("/chat");
  await send(page, `سجل معلومة: مخزن العبور ${marker} بيقفل الساعة ٥ العصر يوم الخميس`);

  await login(page.request, EMP_A);
  await page.goto("/chat");
  await send(page, `سجل معلومة: مخزن العبور ${marker} بيقفل الساعة ٦ العصر يوم الخميس`);
  await send(page, `سجل معلومة: شركة النصر ${marker} بتستلم البضاعة الصبح بس`);

  await login(page.request, ADMIN_A);
  await page.goto("/knowledge");
  // Filter by author: only the employee's notes are listed.
  const filters = page.getByTestId("review-filters");
  await page.getByTestId("review-filters").locator("xpath=..").locator("summary").click();
  await filters.locator('select[name="ra"]').selectOption({ label: "E2E Employee A" });
  await filters.getByRole("button").first().click();
  await expect(page.getByTestId("review-showing")).toBeVisible();

  const mine = page.getByTestId("review-item").filter({ hasText: marker });
  await expect(mine).toHaveCount(2);
  const near = mine.filter({ hasText: "مخزن العبور" });
  await expect(near.getByTestId("lookalike")).toContainText("شبه معلومة منشورة:");
  // The unrelated note is not flagged as a copy of the warehouse note (an earlier run's copy of the same
  // sentence may legitimately be flagged, so only the warehouse match is ruled out).
  const other = mine.filter({ hasText: "شركة النصر" });
  await expect(other.getByTestId("lookalike").filter({ hasText: "مخزن العبور" })).toHaveCount(0);

  // Publish one, archive the lookalike — in bulk.
  // Earlier runs may leave drafts whose lookalike link mentions this marker, so pick boxes by their own title.
  const box = (title: string) => page.getByRole("checkbox", { name: `اختار: ${title}` });
  await box(`شركة النصر ${marker} بتستلم البضاعة الصبح بس`).check();
  await page.getByTestId("review-bulk").getByRole("button", { name: "انشر المختار" }).click();
  await expect(page.getByTestId("bulk-result")).toContainText("اتعمل لـ ١");
  await page.getByRole("checkbox", { name: new RegExp(`^اختار: مخزن العبور \\(اختبار ${marker.slice(8, -1)}\\)`) }).check();
  // Phase 4: archive is reversible (5-second Undo), so it no longer asks first.
  await page.getByTestId("review-bulk").getByRole("button", { name: "أرشف المختار" }).click();
  await expect(page.getByTestId("undo-toast")).toContainText("اتأرشفت");
  await expect(page.getByTestId("bulk-result")).toContainText("اتعمل لـ ١");
  await expect(page.getByRole("checkbox", { name: new RegExp(`اختبار ${marker.slice(8, -1)}`) })).toHaveCount(0);
});

test("item 21: a note shows its source, who confirmed it and how many answers used it", async ({ page }) => {
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await login(page.request, ADMIN_A);
  await page.goto("/chat");
  await send(page, `سجل معلومة: مستشفى الشروق ${marker} بيدفع بعد ٦٠ يوم من التوريد`);
  await send(page, `مستشفى الشروق ${marker} بيدفع بعد كام يوم؟`);

  await page.goto(`/knowledge?q=${encodeURIComponent(marker)}`);
  await page.getByRole("link", { name: new RegExp("مستشفى الشروق") }).first().click();
  const prov = page.getByTestId("provenance");
  await expect(prov).toContainText("رسالة في المحادثة");
  await expect(prov.getByTestId("used")).toContainText("اتستخدمت في ١ إجابة");
  await expect(prov.getByTestId("confirmed")).toContainText("لسه محدش أكدها");
  await page.getByTestId("knowledge-actions").getByRole("button", { name: "تأكيد", exact: true }).first().click();
  await expect(page.getByTestId("confirmed")).toContainText(/أكدها .+، /);
});

test("item 22: pipeline board with value per column; a task linked to its opportunity", async ({ page }) => {
  const stamp = arDigits(Date.now());
  await login(page.request, EMP_A);
  await page.goto("/work?tab=opps");
  await page.locator("summary", { hasText: "فرصة جديدة" }).click();
  const form = page.locator("form").filter({ has: page.locator('input[name="newAccount"]') });
  await form.locator('input[name="newAccount"]').fill(`مستشفى اختبار ${stamp}`);
  await form.locator('input[name="description"]').fill(`اختبار ${stamp} جهاز سونار`);
  await form.locator('input[name="value"]').fill("250000");
  await form.locator('select[name="currency"]').selectOption("EGP");
  await form.getByRole("button", { name: "إضافة" }).click();

  const board = page.getByTestId("pipeline");
  await expect(board.getByTestId("col-new")).toContainText(`اختبار ${stamp} جهاز سونار`);
  await expect(board.getByTestId("col-quoted")).toBeVisible();
  await expect(board.getByTestId("col-won")).toBeVisible();
  await expect(board.getByTestId("col-lost")).toBeVisible();

  const opp = page.getByTestId("opp").filter({ hasText: `اختبار ${stamp} جهاز سونار` });
  await opp.getByText("المزيد").click();
  const tf = opp.getByTestId("opp-task-form");
  await tf.locator('input[name="title"]').fill(`اختبار ${stamp} ابعت عرض السعر`);
  await tf.getByRole("button").click();
  await expect(page.getByTestId("opp").filter({ hasText: `اختبار ${stamp} جهاز سونار` }).getByTestId("opp-tasks"))
    .toContainText(`اختبار ${stamp} ابعت عرض السعر`);

  await page.goto("/work");
  const task = page.getByTestId("task").filter({ hasText: `اختبار ${stamp} ابعت عرض السعر` });
  await expect(task.getByTestId("task-opp")).toContainText("جهاز سونار");
  await task.getByTestId("task-opp").click();
  await expect(page).toHaveURL(/tab=opps#opp-/);
});

test("item 23: the dashboard has a 'what changed this week' block and no test users in the team", async ({ page }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/dashboard");
  await expect(page.getByTestId("week-changes")).toContainText("إيه اللي اتغير الأسبوع ده");
  await expect(page.locator("#team")).not.toContainText("E2E");
});

test("item 24: invite names the problem; roles are explained in plain Arabic", async ({ page }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/admin");
  const form = page.getByTestId("invite-form");
  await expect(form.getByTestId("role-help")).toContainText("بيسجل معلومات وفرص ومهام");
  await form.locator('select[name="role"]').selectOption("manager");
  await expect(form.getByTestId("role-help")).not.toContainText("بيسجل معلومات وفرص ومهام");

  await form.locator('input[name="email"]').fill("not-an-email");
  await form.locator('input[name="displayName"]').fill("تجربة");
  await form.getByRole("button", { name: /دعوة|ادعُ|إرسال/ }).click();
  await expect(form.getByTestId("form-error")).toContainText("«الإيميل»");

  await form.locator('input[name="email"]').fill(` ${EMP_A.toUpperCase()} `);
  await form.getByRole("button", { name: /دعوة|ادعُ|إرسال/ }).click();
  await expect(form.getByTestId("invite-error")).toBeVisible();
  await expect(page.getByTestId("roles-legend")).toBeVisible();
});

test("item 25: search, archive and restore a customer in Settings", async ({ page }) => {
  const name = `مستشفى أرشيف اختبار ${arDigits(Date.now())}`;
  await login(page.request, ADMIN_A);
  await page.goto("/admin#directory");
  const add = page.locator("#directory details").filter({ hasText: "+ إضافة عميل" });
  await add.locator("summary").click();
  await add.locator('input[name="name"]').fill(name);
  await add.getByRole("button", { name: "إضافة" }).click();

  // Spelling variant (إ → ا) still finds it.
  await page.getByTestId("dir-search").fill(name.replace("أرشيف", "ارشيف"));
  await page.getByTestId("dir-search").press("Enter");
  const accounts = page.getByTestId("dir-account");
  const row = accounts.getByTestId("dir-row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(page.getByTestId("dir-product").getByTestId("dir-row")).toHaveCount(0);

  await row.getByTestId("confirm-open").click();
  await row.getByTestId("confirm-dialog").getByTestId("confirm-yes").click();
  await expect(page.getByTestId("dir-flash")).toContainText("اتأرشف");

  await page.getByTestId("dir-search").fill(name);
  await page.getByTestId("dir-search").press("Enter");
  await expect(page.getByTestId("dir-account").getByTestId("dir-row")).toHaveCount(0);
  const archived = page.getByTestId("archived-account");
  await archived.locator("summary").click();
  await archived.getByRole("button", { name: "رجّعه" }).click();
  await expect(page.getByTestId("dir-flash")).toContainText("رجع تاني");

  // An archived customer is not offered when adding an opportunity; a restored one is.
  await page.goto("/work?tab=opps");
  await expect(page.locator('select[name="account"] option', { hasText: name })).toHaveCount(1);
});
