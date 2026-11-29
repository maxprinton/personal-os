// Tests of the budget math (BL-117): src/lib/budget/calc.ts (pure). Run: npm run test:budget
import assert from "node:assert/strict";
import { affordNext, billsDueThisMonth, checkSetup, computeBudget, r2, isFixed, monthsSince, savingPart, usd, type BudgetInput, type BudgetSettings, type BudgetTxn, type EnvelopeInput } from "@/lib/budget/calc";
import { envelopeCharge, holdsMoney, type BudgetRow } from "@/lib/budget-rollover";

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (e) {
    failed++;
    console.error(`✗ ${name}\n  ${e instanceof Error ? e.message.split("\n").join("\n  ") : e}`);
  }
}

const GIGS = "cat-gigs";
const OTHER = "cat-other-income";
const PETS = "cat-pets";
const FOOD = "cat-food";
const base: BudgetSettings = {
  start_date: "2026-11-20",
  savings_percent: 10,
  counted_category_ids: [GIGS],
  opening_spending: 0,
  opening_savings: 0,
  savings_name: "Savings",
  fixed_name: "Fixed costs",
  spending_name: "Spending money",
};
let n = 0;
const tx = (type: "income" | "expense", amount: number, localDate: string, category_id: string | null, payment_template_id: string | null = null): BudgetTxn => ({
  id: `t${++n}`, type, amount, category_id, description: null, localDate, payment_template_id,
});
const run = (txns: BudgetTxn[], over: Partial<BudgetSettings> = {}, skipped: string[] = [], envelopes: EnvelopeInput[] = [], today = "2026-11-25") =>
  computeBudget({ settings: { ...base, ...over }, envelopes, txns, skipped: new Set(skipped), petsCategoryId: PETS, today });

test("saving is the percentage of each counted payment: 10% of 50 = 5", () => {
  assert.equal(savingPart(50, 10), 5);
  const r = run([tx("income", 50, "2026-11-21", GIGS)]);
  assert.equal(r.saved, 5);
  assert.equal(r.savingsTotal, 5);
  assert.equal(r.spendingMoney, 45);
});

test("BL-124: all income counts; the saving is taken only from work pay", () => {
  const r = run([tx("income", 100, "2026-11-21", OTHER), tx("income", 40, "2026-11-22", GIGS)]);
  assert.equal(r.income, 40);
  assert.equal(r.otherIncome, 100);
  assert.equal(r.saved, 4);
  assert.equal(r.spendingMoney, 136);
  assert.match(r.math.spending, /\+ \$100 other income/);
});

test("a skipped payment sets nothing aside and can be seen as skipped", () => {
  const a = tx("income", 100, "2026-11-21", GIGS);
  const b = tx("income", 100, "2026-11-22", GIGS);
  const r = run([a, b], {}, [a.id]);
  assert.equal(r.saved, 10);
  assert.equal(r.skippedCount, 1);
  assert.equal(r.spendingMoney, 190);
  assert.match(r.math.savings, /1 skipped/);
});

test("transactions before the start date or after today do not count", () => {
  const r = run([tx("income", 100, "2026-11-19", GIGS), tx("expense", 30, "2026-11-10", FOOD), tx("income", 100, "2026-11-30", GIGS), tx("income", 20, "2026-11-20", GIGS)]);
  assert.equal(r.income, 20);
  assert.equal(r.spent, 0);
});

test("fixed costs = payments from a recurring template + the Pets category; other expenses are spending", () => {
  const rows = [tx("expense", 12, "2026-11-21", null, "tpl-netflix"), tx("expense", 30, "2026-11-22", PETS), tx("expense", 8, "2026-11-23", FOOD)];
  assert.equal(isFixed(rows[0], PETS), true);
  assert.equal(isFixed(rows[1], PETS), true);
  assert.equal(isFixed(rows[2], PETS), false);
  const r = run(rows);
  assert.equal(r.fixed, 42);
  assert.equal(r.fixedFromPayments, 12);
  assert.equal(r.fixedFromPets, 30);
  assert.equal(r.spent, 8);
  assert.equal(r.spendingMoney, -50);
});

test("spending money = start + income − saved − fixed − spent, shown as negative, never blocking", () => {
  const r = run([tx("income", 120, "2026-11-21", GIGS), tx("expense", 70, "2026-11-22", PETS), tx("expense", 18, "2026-11-23", FOOD)], { opening_spending: 5 });
  assert.equal(r.spendingMoney, 5 + 120 - 12 - 70 - 18);
  assert.equal(r.math.spending, "Spending money = $5 start + $120 income − $12 saved − $70 fixed − $18 spent = $25");
  const neg = run([tx("expense", 10, "2026-11-21", FOOD)]);
  assert.equal(neg.spendingMoney, -10);
  assert.match(neg.math.spending, /= -\$10$/);
});

test("the math line always equals the number it explains", () => {
  const r = run([tx("income", 77.77, "2026-11-21", GIGS), tx("expense", 12.34, "2026-11-22", FOOD), tx("expense", 5.5, "2026-11-23", null, "tpl")], { opening_spending: 3, opening_savings: 20 });
  assert.ok(r.math.spending.endsWith(`= ${usd(r.spendingMoney)}`));
  assert.ok(r.math.savings.endsWith(`= ${usd(r.savingsTotal)}`));
  assert.ok(r.math.fixed.endsWith(`= ${usd(r.fixed)}`));
  assert.equal(r.savingsTotal, 20 + r.saved);
});

test("opening savings and opening spending are the starting point", () => {
  const r = run([], { opening_spending: 40, opening_savings: 15 });
  assert.equal(r.spendingMoney, 40);
  assert.equal(r.savingsTotal, 15);
});

test("no income and nothing logged: all zero, no error", () => {
  const r = run([]);
  assert.equal(r.spendingMoney, 0);
  assert.equal(r.savingsTotal, 0);
  assert.equal(r.fixed, 0);
  assert.equal(r.incomeRows.length, 0);
});

test("a changed or removed payment follows: the saved amount is recalculated, never orphaned", () => {
  const a = tx("income", 100, "2026-11-21", GIGS);
  assert.equal(run([a]).saved, 10);
  assert.equal(run([{ ...a, amount: 60 }]).saved, 6);
  assert.equal(run([]).saved, 0);
});

test("leftover carries over: one running total, no monthly reset", () => {
  const dec = run([tx("income", 100, "2026-11-21", GIGS), tx("expense", 20, "2026-11-22", FOOD)], {}, [], [], "2026-12-15");
  assert.equal(dec.spendingMoney, 100 - 10 - 20);
});

test("months counted since the start", () => {
  assert.equal(monthsSince("2026-11-20", "2026-11-25"), 1);
  assert.equal(monthsSince("2026-11-20", "2027-01-02"), 3);
  assert.equal(monthsSince("2026-11-20", "2026-11-19"), 0);
});

test("an envelope's charge comes out of Spending money and shows in the math line", () => {
  const r = run([tx("income", 100, "2026-11-21", GIGS)], {}, [], [{ id: "e1", name: "Trip", categoryIds: [], monthly: 15, charge: 30 }], "2026-12-05");
  assert.equal(r.customTotal, 30);
  assert.equal(r.spendingMoney, 100 - 10 - 30);
  assert.match(r.math.spending, /− \$30 Trip/);
});

test("spending in an envelope's categories is not counted again as spending", () => {
  const food = tx("expense", 20, "2026-11-22", FOOD);
  const r = run([tx("income", 100, "2026-11-21", GIGS), food], {}, [], [{ id: "e1", name: "Food", categoryIds: [FOOD], monthly: 50, charge: 50 }]);
  assert.equal(r.spent, 0);
  assert.deepEqual(r.envelopeRows.map((t) => t.id), [food.id]);
  assert.equal(r.spendingMoney, 100 - 10 - 50);
});

test("an envelope wins over Fixed costs for a recurring payment in its category", () => {
  const BILLS = "cat-bills";
  const sub = tx("expense", 9, "2026-11-22", BILLS, "tpl-youtube");
  const other = tx("expense", 4, "2026-11-22", null, "tpl-haircut");
  const r = run([tx("income", 100, "2026-11-21", GIGS), sub, other], {}, [], [{ id: "e1", name: "Bills & subs", categoryIds: [BILLS], monthly: 60, charge: 60 }]);
  assert.equal(r.fixed, 4);
  assert.deepEqual(r.fixedRows.map((t) => t.id), [other.id]);
  assert.deepEqual(r.envelopeRows.map((t) => t.id), [sub.id]);
  assert.equal(r.spendingMoney, 100 - 10 - 4 - 60);
});

test("Spending money + envelope balance = the real money (rollover off, settles each month)", () => {
  const env: BudgetRow = { id: "e1", category_id: null, category_ids: [FOOD], limit_amount: 50, period: "monthly", rollover: false, started_on: "2026-11-01" };
  const txns = [tx("income", 300, "2026-11-21", GIGS), tx("expense", 20, "2026-11-22", FOOD), tx("expense", 70, "2026-12-03", FOOD)];
  // November is over: it took only the $20 spent. December holds its $50, but $70 was spent: it takes $70.
  const charge = envelopeCharge(env, txns, "2026-12-10", [], "2026-11-20");
  assert.equal(charge, 90);
  const r = run(txns, {}, [], [{ id: "e1", name: "Food", categoryIds: [FOOD], monthly: 50, charge }], "2026-12-10");
  assert.equal(r.spendingMoney, 300 - 30 - 90);
});

test("a \"Just watch\" envelope holds no money: its recurring payments stay in Fixed costs", () => {
  const BILLS = "cat-bills";
  const watch: BudgetRow = { id: "e1", category_id: null, category_ids: [BILLS], limit_amount: 60, period: "monthly", mode: "watch", started_on: "2026-11-01" };
  const setAside: BudgetRow = { ...watch, id: "e2", mode: "set_aside" };
  assert.equal(holdsMoney(watch), false);
  assert.equal(holdsMoney(setAside), true);
  assert.equal(holdsMoney({ ...watch, mode: undefined }), true); // rows from before 0078
  const sub = tx("expense", 47.8, "2026-11-22", BILLS, "tpl-subs");
  const envs = [watch].filter(holdsMoney).map((e) => ({ id: e.id, name: "Bills", categoryIds: [BILLS], monthly: 60, charge: 60 }));
  const r = run([tx("income", 100, "2026-11-21", GIGS), sub], {}, [], envs);
  assert.equal(r.fixed, 47.8);
  assert.equal(r.customTotal, 0);
  assert.equal(r.spendingMoney, r2(100 - 10 - 47.8));
});

test("afford-next: each item on its own against the money left; a cheaper want can be covered while a need is short", () => {
  const a = affordNext(
    [
      { id: "1", name: "Pants", price: 25, kind: "need" },
      { id: "2", name: "Headphones", price: 80, kind: "want" },
      { id: "3", name: "Cable", price: 5, kind: "want" },
      { id: "4", name: "Gift", price: null, kind: "want" },
    ],
    20
  );
  assert.deepEqual(a.map((x) => [x.state, x.short]), [["short", 5], ["short", 60], ["covered", 0], ["noprice", 0]]);
  assert.equal(affordNext([{ id: "1", name: "x", price: 5, kind: "need" }], -3)[0].short, 8);
});

test("setup checks: percentage range, dates, names, duplicates, amounts", () => {
  const ok = { start_date: "2026-11-24", savings_percent: 10, opening_spending: 0, opening_savings: 0, names: ["Savings", "Fixed costs", "Spending money"] as [string, string, string], buckets: [] };
  assert.equal(checkSetup(ok), null);
  assert.ok(checkSetup({ ...ok, savings_percent: 101 }));
  assert.ok(checkSetup({ ...ok, savings_percent: -1 }));
  assert.ok(checkSetup({ ...ok, savings_percent: Number.NaN }));
  assert.ok(checkSetup({ ...ok, start_date: "24/11/2026" }));
  assert.ok(checkSetup({ ...ok, names: ["", "Fixed costs", "Spending money"] }));
  assert.ok(checkSetup({ ...ok, buckets: [{ name: "savings", monthly_amount: 5 }] }));
  assert.ok(checkSetup({ ...ok, buckets: [{ name: "Trip", monthly_amount: -5 }] }));
  assert.equal(checkSetup({ ...ok, savings_percent: 0 }), null);
});

// ---- Budget v2 (BL-124) ----
const ADJ_IN = "cat-adj-in";
const ADJ_OUT = "cat-adj-out";
const v2 = (txns: BudgetTxn[], extra: Partial<BudgetInput> = {}, over: Partial<BudgetSettings> = {}, envelopes: EnvelopeInput[] = [], today = "2026-12-20") =>
  computeBudget({
    settings: { ...base, start_date: "2026-12-01", savings_percent: 20, ...over },
    envelopes,
    txns,
    skipped: new Set(),
    petsCategoryId: PETS,
    today,
    adjustmentIds: new Set([ADJ_IN, ADJ_OUT]),
    ...extra,
  });

test("BL-124: 20% of a $93 week is $18.60", () => {
  const r = v2([tx("income", 93, "2026-12-05", GIGS)]);
  assert.equal(r.saved, 18.6);
  assert.equal(r.spendingMoney, 74.4);
});

test("BL-124: adjustments count both ways and are not spending", () => {
  const r = v2([tx("income", 93, "2026-12-05", GIGS), tx("income", 10, "2026-12-06", ADJ_IN), tx("expense", 4, "2026-12-07", ADJ_OUT)]);
  assert.equal(r.adjIn, 10);
  assert.equal(r.adjOut, 4);
  assert.equal(r.spent, 0);
  assert.equal(r.spendingMoney, r2(93 - 18.6 + 10 - 4));
  assert.ok(r.math.spending.endsWith(`= ${usd(r.spendingMoney)}`));
  assert.match(r.math.spending, /found \(adjustments\)/);
  assert.match(r.math.spending, /lost \(adjustments\)/);
});

test("BL-124: an adjustment in an envelope's category still counts as an adjustment, not envelope spending", () => {
  const r = v2([tx("expense", 4, "2026-12-07", ADJ_OUT)], {}, {}, [{ id: "e", name: "X", categoryIds: [ADJ_OUT], monthly: 10, charge: 10 }]);
  assert.equal(r.envelopeRows.length, 0);
  assert.equal(r.adjOut, 4);
});

test("BL-124: Fix corrections go to Spending money or Savings and show in the math", () => {
  const r = v2([tx("income", 100, "2026-12-05", GIGS)], { corrections: [{ amount: -3.46, target: "spending" }, { amount: 5, target: "savings" }] });
  assert.equal(r.corrSpending, -3.46);
  assert.equal(r.spendingMoney, r2(100 - 20 - 3.46));
  assert.equal(r.savingsTotal, 25);
  assert.match(r.math.spending, /− \$3\.46 fixes/);
  assert.ok(r.math.savings.endsWith("= $25"));
});

test("BL-124: real-money check = accounts − (Spending money + Savings + what envelopes hold)", () => {
  const FUN = "cat-fun";
  const envs = [{ id: "e", name: "Fun", categoryIds: [FUN], monthly: 38, charge: 12 }];
  const r = v2([tx("income", 100, "2026-12-05", GIGS), tx("expense", 5, "2026-12-06", FUN)], { accountsTotal: 100 }, { opening_spending: 0 }, envs);
  // Spending 100 − 20 − 12 = 68; Savings 20; Fun holds 12 − 5 = 7; total 95; the accounts hold 100 − 5 = 95 in reality
  assert.equal(r.envelopesHeld, 7);
  assert.equal(r.budgetTotal, 95);
  assert.equal(r.gap, 5);
  assert.equal(v2([], {}).gap, null);
});

test("BL-124: savings vs the savings account: what still has to be moved", () => {
  const r = v2([tx("income", 93, "2026-12-05", GIGS)], { savingsAccountBalance: 10 });
  assert.equal(r.toMove, 8.6);
  assert.equal(r.inSavingsAccount, 10);
  assert.equal(v2([tx("income", 93, "2026-12-05", GIGS)], { savingsAccountBalance: 30 }).toMove, 0);
  assert.equal(v2([tx("income", 93, "2026-12-05", GIGS)]).toMove, 0);
});

test("BL-124: money taken out of savings: used lowers Savings, borrowed keeps it (to move), not answered = used", () => {
  const pay = tx("income", 100, "2026-12-05", GIGS); // 20 saved
  const w = (kind: "used" | "borrowed" | null) => [{ id: "w1", amount: 15, localDate: "2026-12-10", toAccountId: "acc-main", kind }];
  // Ahorro got the $20, then $15 went out: it holds $5
  const used = v2([pay], { savingsAccountBalance: 5, savingsWithdrawals: w("used") });
  assert.equal(used.savingsTotal, 5);
  assert.equal(used.toMove, 0);
  assert.equal(used.spendingMoney, r2(100 - 20 + 15));
  assert.equal(used.usedSavings, 15);
  assert.match(used.math.savings, /− \$15 used/);
  assert.match(used.math.spending, /\+ \$15 taken from Savings/);
  const open = v2([pay], { savingsAccountBalance: 5, savingsWithdrawals: w(null) });
  assert.equal(open.savingsTotal, 5);
  assert.equal(open.usedSavings, 15);
  const borrowed = v2([pay], { savingsAccountBalance: 5, savingsWithdrawals: w("borrowed") });
  assert.equal(borrowed.savingsTotal, 20);
  assert.equal(borrowed.toMove, 15);
  assert.equal(borrowed.borrowedSavings, 15);
  assert.equal(borrowed.spendingMoney, 80);
  // Either way Savings + Spending money = the same real money (100)
  assert.equal(r2(used.savingsTotal + used.spendingMoney), 100);
  assert.equal(r2(borrowed.savingsTotal + borrowed.spendingMoney), 100);
});

test("BL-124: putting more into savings than asked counts as extra savings, taken from Spending money", () => {
  const r = v2([tx("income", 100, "2026-12-05", GIGS)], { savingsAccountBalance: 60 });
  assert.equal(r.extraSaved, 40);
  assert.equal(r.savingsTotal, 60);
  assert.equal(r.spendingMoney, 40);
  assert.equal(r.toMove, 0);
  assert.match(r.math.savings, /\+ \$40 extra put in/);
  assert.ok(r.math.spending.endsWith(`= ${usd(r.spendingMoney)}`));
  // A deposit first pays back what was borrowed: $15 borrowed, Ahorro back to $20 = nothing extra, nothing to move
  const back = v2([tx("income", 100, "2026-12-05", GIGS)], { savingsAccountBalance: 20, savingsWithdrawals: [{ id: "w", amount: 15, localDate: "2026-12-10", toAccountId: "a", kind: "borrowed" }] });
  assert.equal(back.extraSaved, 0);
  assert.equal(back.toMove, 0);
  assert.equal(back.savingsTotal, 20);
});

test("BL-124: withdrawals before the start date are ignored", () => {
  const r = v2([], { savingsAccountBalance: 0, savingsWithdrawals: [{ id: "w", amount: 9, localDate: "2026-11-20", toAccountId: "a", kind: null }] });
  assert.equal(r.usedSavings, 0);
  assert.equal(r.withdrawals.length, 0);
});

test("BL-124: after bills, good month and cushion", () => {
  const r = v2([tx("income", 400, "2026-12-05", GIGS)], { billsDue: 54.98, planIncome: 320, cushionTarget: 250 });
  assert.equal(r.afterBills, r2(r.spendingMoney - 54.98));
  assert.deepEqual(r.goodMonth, { extra: 80, suggest: 40 });
  assert.deepEqual(r.cushion, { target: 250, have: 80, left: 170, pct: 32 });
  assert.equal(v2([tx("income", 300, "2026-12-05", GIGS)], { planIncome: 320 }).goodMonth, null);
  assert.equal(v2([tx("income", 400, "2026-11-05", GIGS)], { planIncome: 320 }, { start_date: "2026-11-01" }).goodMonth, null); // last month's pay
});

test("BL-124: bills due this month: unpaid, this month only (overdue included), skips income and envelope-held ones", () => {
  const tpl = (o: Partial<{ type: string; expected_amount: number | null; category_id: string | null }> = {}) => ({ type: "expense", expected_amount: 9, category_id: null, ...o });
  const b = billsDueThisMonth(
    [
      { event_date: "2026-12-02", payment_status: null, payment_expected_amount: null, template: tpl({ expected_amount: 4.99 }) },
      { event_date: "2026-12-13", payment_status: null, payment_expected_amount: 24, template: tpl() },
      { event_date: "2026-12-11", payment_status: "paid", payment_expected_amount: null, template: tpl() },
      { event_date: "2027-01-02", payment_status: null, payment_expected_amount: null, template: tpl() },
      { event_date: "2026-12-20", payment_status: null, payment_expected_amount: null, template: tpl({ type: "income" }) },
      { event_date: "2026-12-21", payment_status: null, payment_expected_amount: null, template: tpl({ category_id: "held" }) },
    ],
    "2026-12-10",
    new Set(["held"])
  );
  assert.deepEqual(b, { total: 28.99, count: 2 });
});

// ---- Saving starts later than the budget (migration 0084, 29 Nov 2026) ----
test("0084: work pay before the saving day sets nothing aside; from that day, 20%", () => {
  const dec = tx("income", 100, "2026-12-10", GIGS);
  const jan = tx("income", 100, "2027-01-05", GIGS);
  const r = v2([dec, jan], { savingsFrom: "2027-01-01" }, {}, [], "2027-01-10");
  assert.equal(r.saved, 20);
  assert.equal(r.spendingMoney, 180);
  assert.equal(r.income, 200);
  assert.match(r.math.savings, /20% of \$100 income, saving starts 2027-01-01/);
});

test("0084: before the saving day, the whole work pay is Spending money", () => {
  const r = v2([tx("income", 145, "2026-12-03", GIGS)], { savingsFrom: "2027-01-01" }, {}, [], "2026-12-05");
  assert.equal(r.saved, 0);
  assert.equal(r.spendingMoney, 145);
  assert.match(r.math.savings, /saving starts 2027-01-01/);
});

test("0084: no saving day (or one before the start) works as before", () => {
  const a = v2([tx("income", 93, "2026-12-05", GIGS)], { savingsFrom: null });
  const b = v2([tx("income", 93, "2026-12-05", GIGS)], { savingsFrom: "2026-11-01" });
  assert.equal(a.saved, 18.6);
  assert.equal(b.saved, 18.6);
  assert.doesNotMatch(b.math.savings, /saving starts/);
});

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
