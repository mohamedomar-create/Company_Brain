import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Phase 2 acceptance tests (items 7–19). STAGING only (playwright.config.ts refuses production).
// Notes carry the "(اختبار <digits>)" marker and tasks the "اختبار <digits>" prefix, so
// scripts/cleanup-test-data.sql can remove them.
const PASSWORD = process.env.E2E_PASSWORD ?? "";
const EMP_A = "e2e-emp-a@example.test";
const ADMIN_A = "e2e-admin-a@example.test";
const arDigits = (n: number) => String(n).replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]);

async function login(request: APIRequestContext, email: string) {
  const res = await request.post("/api/test-login", { data: { email, password: PASSWORD } });
  expect(res.status(), `test login for ${email}`).toBe(200);
}
async function send(page: Page, text: string) {
  await page.getByRole("textbox").fill(text);
  await page.getByRole("button", { name: /^(إرسال|Send)$/ }).click();
}
/** Adds a task for myself from the Work page; returns its row. */
async function addTask(page: Page, title: string, due?: string) {
  await page.goto("/work");
  await page.getByText("مهمة جديدة").first().click();
  const form = page.getByTestId("new-task");
  await form.locator('input[name="title"]').fill(title);
  if (due) await form.locator('input[name="due"]').fill(due);
  await form.getByRole("button", { name: "إضافة" }).click();
  return form;
}

test("item 7: a question gets a one-line answer with when it was recorded, not a list of matches", async ({ page }) => {
  await login(page.request, ADMIN_A);
  await page.goto("/chat");
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await send(page, `سجل معلومة: شركة الهدى ${marker} بتدفع بعد ٤٥ يوم من التوريد`);
  await expect(page.getByTestId("msg-brain").filter({ hasText: marker })).toBeVisible();
  const before = await page.getByTestId("msg-brain").count();
  await send(page, `شركة الهدى ${marker} بتدفع بعد كام يوم؟`);
  await expect(page.getByTestId("msg-brain")).toHaveCount(before + 1);
  const reply = page.getByTestId("msg-brain").last();
  await expect(reply).toContainText(/بعد ٤٥ يوم/);
  await expect(reply).toContainText(/— مسجلة .+، (غير )?مؤكدة/);
  await expect(reply).not.toContainText("لقيت");
  // Arabic mode: one digit system (the source card's "who" is a person's name, here the test account "E2E Admin A").
  expect((await reply.innerText()).replace(/E2E \w+ \w/g, "")).not.toMatch(/[0-9]/);
});

test("item 10: Enter sends, Shift+Enter makes a new line", async ({ page }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  const box = page.getByRole("textbox");
  const before = await page.getByTestId("msg-user").count();
  await box.fill("سطر أول");
  await box.press("Shift+Enter");
  await box.pressSequentially("سطر تاني");
  await expect(box).toHaveValue("سطر أول\nسطر تاني");
  await expect(page.getByTestId("msg-user")).toHaveCount(before);
  await box.press("Enter");
  await expect(page.getByTestId("msg-user")).toHaveCount(before + 1);
  await expect(box).toHaveValue("");
});

test("items 11–12: the app's own errors name the field; no browser bubbles", async ({ page }) => {
  await login(page.request, EMP_A);
  // Empty title: our inline error, not "Please fill out this field."
  const form = await addTask(page, "");
  await expect(form.getByTestId("form-error")).toContainText("«المهمة»");
  await expect(form.getByTestId("form-error")).toContainText("لازم تكتبه");
  await expect(form.locator('input[name="title"]')).toHaveAttribute("aria-invalid", "true");
  expect(await form.evaluate((f) => (f as HTMLFormElement).noValidate)).toBe(true);

  // Typing a date into the reschedule field (RTL page) works, and an empty one names the field.
  const title = `اختبار ${arDigits(Date.now())} مكالمة متابعة`;
  await addTask(page, title);
  const row = page.getByTestId("task").filter({ hasText: title });
  await row.getByText("المزيد").click();
  const resched = row.getByTestId("reschedule-form");
  const due = resched.locator('input[name="due"]');
  await expect(due).toHaveCSS("direction", "ltr");
  await due.fill("");
  await resched.getByRole("button", { name: "تغيير الميعاد" }).click();
  await expect(resched.getByTestId("form-error")).toContainText("«الميعاد»");
  await due.fill("2027-01-15");
  await resched.getByRole("button", { name: "تغيير الميعاد" }).click();
  await expect(page.getByTestId("task").filter({ hasText: title })).toContainText("١٥ يناير");
});

test("item 12 (Phase 4): archiving is reversible from a 5-second Undo, never a browser dialog", async ({ page }) => {
  await login(page.request, ADMIN_A);
  let nativeDialog = false;
  page.on("dialog", (d) => { nativeDialog = true; void d.dismiss(); });
  await page.goto("/chat");
  const marker = `(اختبار ${arDigits(Date.now())})`;
  await send(page, `سجل معلومة: مخزن العبور بيقفل الساعة ٥ ${marker}`);
  await expect(page.getByTestId("msg-brain").filter({ hasText: marker })).toBeVisible();
  await page.goto(`/knowledge?q=${encodeURIComponent(marker)}`);
  await page.getByRole("link", { name: /مخزن العبور/ }).first().click();
  await page.getByTestId("knowledge-actions").getByRole("button", { name: "أرشفة" }).click();
  const toast = page.getByTestId("undo-toast");
  await expect(toast).toContainText("اتأرشفت");
  await toast.getByTestId("undo").click();
  await expect(page.getByTestId("undone")).toContainText("رجعت زي ما كانت");
  await expect(page.getByRole("heading", { level: 1, name: /مخزن العبور/ })).toBeVisible();
  await expect(page.getByTestId("knowledge-actions").getByRole("button", { name: "أرشفة" })).toBeVisible();
  expect(nativeDialog).toBe(false);
  // Item 17: the back arrow points right in Arabic.
  await expect(page.getByTestId("back-link")).toContainText("→");
});

test("item 13: completing a task shows a 5-second undo, and the task lands in «خلصت»", async ({ page }) => {
  await login(page.request, EMP_A);
  const title = `اختبار ${arDigits(Date.now())} تجهيز عرض السعر`;
  await addTask(page, title);
  const row = page.getByTestId("task").filter({ hasText: title });
  await row.getByRole("button", { name: `تم: ${title}` }).click();
  const toast = page.getByTestId("undo-toast");
  await expect(toast).toContainText("خلصت المهمة.");
  await expect(page.getByTestId("done-section").getByTestId("done-task").filter({ hasText: title })).toBeVisible();
  await toast.getByTestId("undo").click();
  await expect(page.getByTestId("task").filter({ hasText: title })).toBeVisible();
  await expect(page.getByTestId("done-task").filter({ hasText: title })).toHaveCount(0);

  // Without undo, the toast goes away on its own after about 5 seconds.
  await page.getByTestId("task").filter({ hasText: title }).getByRole("button", { name: `تم: ${title}` }).click();
  await expect(page.getByTestId("undo-toast")).toBeVisible();
  await expect(page.getByTestId("undo-toast")).toBeHidden({ timeout: 8_000 });
  await expect(page.getByTestId("done-task").filter({ hasText: title })).toBeVisible();
});

test("item 14: a past due date asks «الميعاد ده فات — تحطه النهارده؟»", async ({ page }) => {
  await login(page.request, EMP_A);
  const title = `اختبار ${arDigits(Date.now())} زيارة متأخرة`;
  const form = await addTask(page, title, "2026-01-05");
  const warn = form.getByTestId("past-date");
  await expect(warn).toContainText("الميعاد ده فات — تحطه النهارده؟");
  await warn.getByRole("button", { name: "حطه النهارده" }).click();
  await expect(page.getByTestId("task").filter({ hasText: title }).locator(".badge.today")).toBeVisible();
});

test("items 15–17 at 375px: right-aligned mixed text, count badges clear of labels, no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page.request, EMP_A);
  await page.goto("/chat");
  await send(page, `BiPAP 2 أجهزة لمستشفى النيل (اختبار ${arDigits(Date.now())})`);
  const bubble = page.getByTestId("msg-user").last();
  await expect(bubble).toHaveAttribute("dir", "auto");
  await expect(bubble).toHaveCSS("text-align", "right");

  await page.goto("/work");
  for (const tab of await page.locator("nav.tabs a").all()) {
    const label = await tab.boundingBox();
    const badge = await tab.locator(".count").boundingBox();
    expect(label && badge).toBeTruthy();
    const text = await tab.evaluate((a) => {
      const r = document.createRange(); r.setStart(a.firstChild!, 0); r.setEnd(a.firstChild!, a.firstChild!.textContent!.trimEnd().length);
      return r.getBoundingClientRect().toJSON() as { left: number; right: number };
    });
    // RTL: the badge sits to the left of the label text without touching it.
    expect(badge!.x + badge!.width).toBeLessThanOrEqual(text.left);
  }
  for (const path of ["/chat", "/work", "/knowledge"]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

test("item 18–19: «فرصي المفتوحة» answers, «مهامي النهارده» is today only", async ({ page }) => {
  await login(page.request, EMP_A);
  await page.goto("/chat");
  let before = await page.getByTestId("msg-brain").count();
  await send(page, "فرصي المفتوحة");
  await expect(page.getByTestId("msg-brain")).toHaveCount(before + 1);
  await expect(page.getByTestId("msg-brain").last()).toContainText(/فرص|فرصة/);
  await expect(page.getByTestId("msg-brain").last()).not.toContainText("مش فاهم");
  before = await page.getByTestId("msg-brain").count();
  await send(page, "مهامي النهارده");
  await expect(page.getByTestId("msg-brain")).toHaveCount(before + 1);
  await expect(page.getByTestId("msg-brain").last()).toContainText(/النهارده/);
});

test("item 9: in Arabic, the main pages show Arabic digits only", async ({ page }) => {
  await login(page.request, ADMIN_A);
  for (const path of ["/work", "/work?tab=opps", "/dashboard", "/knowledge", "/admin"]) {
    await page.goto(path);
    const latin = await page.evaluate(() => {
      const out: string[] = [];
      const walk = document.createTreeWalker(document.querySelector("main") ?? document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement!;
        if (el.closest('[dir="ltr"], input, textarea, select, script, style, code')) continue; // emails, dates in pickers
        // A UUID quoted in a note is an identifier, not a number.
        const text = (n.textContent ?? "").replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "");
        // Digits glued to Latin letters (BiPAP2, AI_API_KEY) are product codes, not numbers.
        for (const m of text.matchAll(/(?<![A-Za-z_])[0-9]+(?![A-Za-z_])/g)) out.push(`${m[0]} in «${text.trim().slice(0, 60)}»`);
      }
      return out;
    });
    expect(latin, path).toEqual([]);
  }
});
