import { fmtNumber } from "@/lib/format";
import type { Money, Stage } from "@/lib/domain/work";
import { normalizeForMatch } from "@/lib/domain/dates";
import { dictionaries, type Lang } from "@/lib/i18n";

/** "Account: description", without repeating the name when the description already starts with it. */
const what = (acc: string, desc: string) =>
  acc && normalizeForMatch(desc).startsWith(normalizeForMatch(acc)) ? desc : `${acc}: ${desc}`;

export const stageLabel = (stage: string, lang: Lang) => dictionaries[lang].w.stage[stage as Stage] ?? stage;

const num = (n: number, lang: Lang) => fmtNumber(n, lang);
export const money = (m: Money | { value: number | null; currency: string | null } | null, lang: Lang) =>
  m?.value == null || !m.currency ? null : `${num(m.value, lang)} ${m.currency}`;

export const W = {
  ar: {
    failed: "ماقدرتش أسجل ده دلوقتي. جرب تاني.",
    offer: "المساعد الذكي مش متاح دلوقتي. أسجل الرسالة دي إزاي؟",
    recordOpp: "سجلها فرصة",
    recordTask: "سجلها مهمة",
    recordNote: "سجلها معلومة",
    recordNo: "لا، شكراً",
    recordSkipped: "تمام، مش هسجل حاجة.",
    newAccount: (n: string) => `عميل جديد: ${n}`,
    whichAccountName: "الفرصة دي لأنهي عميل؟ اكتب اسم العميل.",
    whichAccount: "أنهي عميل تقصد؟",
    whichAccountOrType: "أنهي عميل تقصد؟ اختار، أو اكتب اسم العميل.",
    whichDate: "تقصد أنهي يوم؟",
    whichItem: (n: string) => `فيه أكتر من حاجة فيها ${n}. تقصد أنهي واحدة؟`,
    noteLabel: (t: string) => `معلومة: «${t}»`,
    oppLabel: (acc: string, desc: string) => `فرصة: ${[acc, desc].filter(Boolean).join(" — ")}`.slice(0, 80),
    noNumberFound: (n: string) => `مالقيتش معلومة أو فرصة اتكلمنا عنها فيها ${n}. افتح المعلومة من «المعرفة» وصححها من هناك.`,
    noteCorrected: "تمام، صححت المعلومة:",
    before: "قبل",
    after: "بعد",
    policyPending: "دي سياسة: النص الجديد مستني اعتماد الأدمن، والقديم ساري لحد ما يتعتمد.",
    noteNeedsAdmin: "المعلومة دي منشورة، وتصحيحها بيكون من الأدمن. ابعتله التصحيح أو اطلب منه يعدلها.",
    followUpDefault: (n: string) => `متابعة ${n}`.trim(),
    oppSaved: (acc: string, desc: string, qty: number | null, m: Money | null, dup: boolean) =>
      `${dup ? "الفرصة دي متسجلة قبل كده" : "تمام، سجلت فرصة"} — ${what(acc, desc)}` +
      (qty ? ` (الكمية ${num(qty, "ar")})` : "") + (money(m, "ar") ? ` بقيمة ${money(m, "ar")}` : "") + ".",
    followUpSaved: (t: string, day: string | null) => `ومهمة متابعة: «${t}»${day ? ` يوم ${day}` : ""}.`,
    pastDate: "الميعاد ده فات — تحطه النهارده؟",
    useToday: "حطها النهارده",
    keepDate: (day: string) => `سيبها ${day}`,
    taskSaved: (t: string, day: string | null, dup: boolean) =>
      `${dup ? "المهمة دي متسجلة قبل كده" : "تمام، سجلت مهمة"}: «${t}»${day ? ` — ميعادها ${day}` : " — من غير ميعاد"}.`,
    accountCreated: (n: string) => `ضفت «${n}» كعميل جديد.`,
    qtyCorrected: (acc: string, from: number | null, to: number) =>
      `تمام، عدلت الكمية في فرصة ${acc} من ${from ?? "—"} لـ ${to}.`,
    noOpps: "مفيش فرص مفتوحة ليك دلوقتي. اكتب «فرصة: …» عشان تسجل واحدة.",
    oppsHeader: (n: number) => `عندك ${n} فرصة مفتوحة:`,
    noTasks: "مفيش مهام مفتوحة ليك. اكتب «مهمة: …» أو «فكرني …».",
    tasksSummary: (c: { total: number; overdue: number; dueToday: number; upcoming: number; unscheduled: number; pending: number }) =>
      [`عندك ${c.total} مهمة مفتوحة:`, `• النهارده: ${c.dueToday}`, `• متأخرة: ${c.overdue}`, `• الجاية: ${c.upcoming}`, `• من غير ميعاد: ${c.unscheduled}`]
        .concat(c.pending ? [`• مستنية تأكيدك: ${c.pending}`] : []).join("\n"),
    todaySummary: (due: number, late: number) =>
      (due ? `عندك ${num(due, "ar")} مهمة النهارده.` : "مفيش مهام ميعادها النهارده.") +
      (late ? ` وفيه ${num(late, "ar")} متأخرة من قبل كده.` : ""),
    noOverdue: "مفيش مهام متأخرة.",
    overdueHeader: (n: number) => `فيه ${n} مهمة متأخرة:`,
    // Phase 5
    cannotAssign: "تقدر تسجل مهام لنفسك. المدير أو الأدمن هو اللي يدي مهمة لحد تاني.",
    cannotAssignTo: (n: string) => `مش مسموح لك تدي مهمة لـ ${n}. المدير بيدي مهام لفريقه بس.`,
    noPerson: (n: string) => `مالقيتش حد اسمه «${n}» في الشركة. اكتب الاسم زي ما هو في قايمة الأعضاء.`,
    whichPerson: "تقصد مين؟",
    taskAssigned: (n: string, t: string, day: string | null, dup: boolean) =>
      `${dup ? "المهمة دي اتبعتت قبل كده" : `تمام، بعت لـ ${n} مهمة`}: «${t}»${day ? ` — ميعادها ${day}` : " — من غير ميعاد"}. هيوصله إشعار ويأكد إنه استلمها.`,
    nothingToAccept: "مفيش مهام مستنية تأكيدك.",
    whichTask: "أنهي مهمة قبلتها؟",
    acceptAll: "كلهم",
    accepted: (titles: string[]) => titles.length === 1 ? `تمام، قبلت المهمة: «${titles[0]}».` : `تمام، قبلت ${num(titles.length, "ar")} مهام.`,
    whichCustomer: (k: string) => k === "collection" ? "الوعد ده من أنهي عميل؟ اكتب اسم العميل." : "الطلب ده لأنهي عميل؟ اكتب اسم العميل.",
    howMuch: "المبلغ كام؟",
    whenPromised: "وعد يحول إمتى؟ اكتب اليوم.",
    promiseSaved: (acc: string, amount: string, day: string, dup: boolean) =>
      `${dup ? "الوعد ده متسجل قبل كده" : "تمام، سجلت وعد"}: ${acc} هيحول ${amount} يوم ${day}.`,
    promiseIsNotReceipt: "ده وعد بالدفع، مش تحصيل ولا قيد في الحسابات. هفكرك بيه في ملخص الصبح يومها.",
    requestSaved: (k: string, acc: string | null, t: string, dup: boolean) =>
      `${dup ? "الطلب ده متسجل قبل كده" : `تمام، سجلت ${({ order: "طلب توريد", service: "طلب صيانة", idea: "فكرة", collection: "وعد دفع" } as Record<string, string>)[k]}`}` +
      `${acc ? ` لـ ${acc}` : ""}: «${t}».`,
    routedTo: (n: string) => `راح لـ ${n}.`,
    waitsForOwner: "لسه محدش مسؤول عن النوع ده من الطلبات — الأدمن هيحدد مين يستلمه.",
    errors: {
      stale_version: "حد عدل الفرصة دي في نفس الوقت. افتحها تاني وجرب.",
      forbidden: "مش مسموح لك تعمل ده.",
      not_found: "مالقيتهاش، أو مش متاحة ليك.",
      invalid: "البيانات دي مش صحيحة.",
      not_editable: "الفرصة دي اتقفلت ومينفعش تتعدل.",
      expired: "السؤال ده انتهى. ابعت طلبك تاني.",
      failed: "ماقدرتش أكمل دلوقتي. جرب تاني.",
    },
  },
  en: {
    failed: "I couldn't record that right now. Please try again.",
    offer: "The AI assistant is unavailable right now. How should I record this message?",
    recordOpp: "As an opportunity",
    recordTask: "As a task",
    recordNote: "As a note",
    recordNo: "No, thanks",
    recordSkipped: "OK, nothing recorded.",
    newAccount: (n: string) => `New customer: ${n}`,
    whichAccountName: "Which customer is this opportunity for? Type the customer's name.",
    whichAccount: "Which customer do you mean?",
    whichAccountOrType: "Which customer do you mean? Pick one, or type the name.",
    whichDate: "Which day do you mean?",
    whichItem: (n: string) => `More than one item has ${n}. Which one do you mean?`,
    noteLabel: (t: string) => `Note: “${t}”`,
    oppLabel: (acc: string, desc: string) => `Opportunity: ${[acc, desc].filter(Boolean).join(" — ")}`.slice(0, 80),
    noNumberFound: (n: string) => `I found no note or opportunity we talked about with ${n}. Open the note under Knowledge and correct it there.`,
    noteCorrected: "Done, I corrected the note:",
    before: "Before",
    after: "After",
    policyPending: "This is a policy: the new text waits for an admin's approval; the current one stays in force until then.",
    noteNeedsAdmin: "This note is published, so an admin corrects it. Send them the correction or ask them to edit it.",
    followUpDefault: (n: string) => `Follow up ${n}`.trim(),
    oppSaved: (acc: string, desc: string, qty: number | null, m: Money | null, dup: boolean) =>
      `${dup ? "That opportunity was already recorded" : "Done — opportunity recorded"} — ${what(acc, desc)}` +
      (qty ? ` (quantity ${qty})` : "") + (money(m, "en") ? `, value ${money(m, "en")}` : "") + ".",
    followUpSaved: (t: string, day: string | null) => `Follow-up task: “${t}”${day ? ` on ${day}` : ""}.`,
    pastDate: "That date has passed — set it for today?",
    useToday: "Set for today",
    keepDate: (day: string) => `Keep ${day}`,
    taskSaved: (t: string, day: string | null, dup: boolean) =>
      `${dup ? "That task was already recorded" : "Done — task recorded"}: “${t}”${day ? ` — due ${day}` : " — no due date"}.`,
    accountCreated: (n: string) => `Added “${n}” as a new customer.`,
    qtyCorrected: (acc: string, from: number | null, to: number) =>
      `Done — changed the quantity on the ${acc} opportunity from ${from ?? "—"} to ${to}.`,
    noOpps: "You have no open opportunities. Write “opportunity: …” to record one.",
    oppsHeader: (n: number) => `You have ${n} open opportunit${n === 1 ? "y" : "ies"}:`,
    noTasks: "You have no open tasks. Write “task: …” or “remind me …”.",
    tasksSummary: (c: { total: number; overdue: number; dueToday: number; upcoming: number; unscheduled: number; pending: number }) =>
      [`You have ${c.total} open task${c.total === 1 ? "" : "s"}:`, `• Due today: ${c.dueToday}`, `• Overdue: ${c.overdue}`, `• Upcoming: ${c.upcoming}`,
        `• No due date: ${c.unscheduled}`].concat(c.pending ? [`• Waiting for your acknowledgment: ${c.pending}`] : []).join("\n"),
    todaySummary: (due: number, late: number) =>
      (due ? `You have ${due} task${due === 1 ? "" : "s"} due today.` : "Nothing is due today.") +
      (late ? ` ${late} more ${late === 1 ? "is" : "are"} overdue.` : ""),
    noOverdue: "No overdue tasks.",
    overdueHeader: (n: number) => `${n} overdue task${n === 1 ? "" : "s"}:`,
    // Phase 5
    cannotAssign: "You can record tasks for yourself. A manager or admin gives tasks to other people.",
    cannotAssignTo: (n: string) => `You can't give ${n} a task. Managers give tasks to their own team.`,
    noPerson: (n: string) => `I couldn't find “${n}” in the company. Write the name as it appears in the member list.`,
    whichPerson: "Who do you mean?",
    taskAssigned: (n: string, t: string, day: string | null, dup: boolean) =>
      `${dup ? "That task was already sent" : `Done — sent ${n} a task`}: “${t}”${day ? ` — due ${day}` : " — no due date"}. They'll be notified and asked to accept it.`,
    nothingToAccept: "No tasks are waiting for you to accept.",
    whichTask: "Which task are you accepting?",
    acceptAll: "All of them",
    accepted: (titles: string[]) => titles.length === 1 ? `Done — you accepted: “${titles[0]}”.` : `Done — you accepted ${titles.length} tasks.`,
    whichCustomer: (k: string) => k === "collection" ? "Which customer made this promise? Type the customer's name." : "Which customer is this request for? Type the customer's name.",
    howMuch: "How much?",
    whenPromised: "When did they promise to pay? Type the day.",
    promiseSaved: (acc: string, amount: string, day: string, dup: boolean) =>
      `${dup ? "That promise was already recorded" : "Done — promise recorded"}: ${acc} will pay ${amount} on ${day}.`,
    promiseIsNotReceipt: "This is a promise to pay, not a payment received or an accounting entry. I'll remind you in that morning's summary.",
    requestSaved: (k: string, acc: string | null, t: string, dup: boolean) =>
      `${dup ? "That request was already recorded" : `Done — ${({ order: "order request", service: "service request", idea: "idea", collection: "payment promise" } as Record<string, string>)[k]} recorded`}` +
      `${acc ? ` for ${acc}` : ""}: “${t}”.`,
    routedTo: (n: string) => `Sent to ${n}.`,
    waitsForOwner: "Nobody handles this kind of request yet — an admin will choose who takes it.",
    errors: {
      stale_version: "Someone changed this at the same time. Reopen it and try again.",
      forbidden: "You're not allowed to do that.",
      not_found: "Not found, or not available to you.",
      invalid: "That data isn't valid.",
      not_editable: "This opportunity is closed and can't be edited.",
      expired: "That question has expired. Send your request again.",
      failed: "I couldn't finish that right now. Please try again.",
    },
  },
};
