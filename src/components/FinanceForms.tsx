"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { addAccount, addCategory, addTransaction, addTransfer, type FinanceSaveState } from "@/app/finance-actions";
import type { ActionState } from "@/app/actions";

import { WritingInput } from "@/components/WritingField";
type Opt = { id: string; name: string };
type CatOpt = Opt & { kind: "income" | "expense" };

const input = "rounded-md border border-line-strong px-3 py-2 text-sm";

function useResetOnOk(state: ActionState) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) ref.current?.reset();
  }, [state]);
  return ref;
}

function Feedback({ state, ok }: { state: ActionState; ok: string }) {
  if (state.error) return <p className="text-sm text-danger">{state.error}</p>;
  if (state.ok) return <p className="text-sm text-success">{ok}</p>;
  return null;
}

/** Today's date (YYYY-MM-DD) in the user's timezone, from the browser clock. */
function todayIn(tz: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return null;
  }
}

/**
 * The date box of a new entry. It follows the real "today" even when the page stays open overnight
 * (checked when the tab comes back and every minute), unless you picked another day yourself.
 * After a save it goes back to today. A day that isn't today is highlighted.
 */
function useEntryDate(serverToday: string, tz: string, savedAt: number | undefined) {
  const [today, setToday] = useState(serverToday);
  const [date, setDate] = useState(serverToday);
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    const check = () => {
      const t = todayIn(tz);
      if (t) setToday(t);
    };
    check();
    const timer = setInterval(check, 60_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [tz]);
  useEffect(() => {
    if (!picked) setDate(today);
  }, [today, picked]);
  useEffect(() => {
    if (savedAt) {
      setPicked(false);
      setDate(todayIn(tz) ?? today);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedAt]);
  const choose = (v: string) => {
    setDate(v);
    setPicked(v !== today);
  };
  return { date, today, choose, notToday: date !== today };
}

function DateBox({ d }: { d: ReturnType<typeof useEntryDate> }) {
  return (
    <div className="flex flex-col gap-0.5">
      <input
        type="date"
        name="date"
        value={d.date}
        onChange={(e) => d.choose(e.target.value || d.today)}
        className={`${input} ${d.notToday ? "border-warning bg-warning-soft" : ""}`}
        title={d.notToday ? "This is not today" : undefined}
      />
      {d.notToday && (
        <button type="button" onClick={() => d.choose(d.today)} className="text-left text-xs text-warning underline">
          Not today · use today
        </button>
      )}
    </div>
  );
}

/** 0089: the entry is dated before an account's real balance; ask before saving. */
function BackdatedQuestion({ state, pending, kind }: { state: FinanceSaveState; pending: boolean; kind: "transaction" | "transfer" }) {
  if (!state.ask) return null;
  const { day, hits } = state.ask;
  const names = hits.map((h) => `${h.accountName} (set ${h.label})`).join(" and ");
  const btn = "rounded-md border px-3 py-1.5 text-sm transition-colors disabled:opacity-50";
  return (
    <div className="col-span-2 space-y-2 rounded-md border border-warning bg-warning-soft p-3 text-sm sm:col-span-4">
      <p>
        This {kind} is dated <b>{day}</b>, before the real balance you set for <b>{names}</b>.{" "}
        <b>Was it already in that balance?</b>
      </p>
      <p className="text-xs text-muted">If it wasn&apos;t and you say yes, the balance won&apos;t change, and you&apos;ll get an adjustment later.</p>
      <div className="flex flex-wrap gap-2">
        <button name="in_balance" value="no" disabled={pending} className={`${btn} border-accent bg-accent text-accent-fg hover:bg-accent-hover`}>
          No, count it now
        </button>
        <button name="in_balance" value="yes" disabled={pending} className={`${btn} border-edge hover:bg-subtle`}>
          Yes, it&apos;s already in it
        </button>
        <button name="use_today" value="1" disabled={pending} className={`${btn} border-edge hover:bg-subtle`}>
          Oops, it&apos;s today
        </button>
      </div>
    </div>
  );
}

export function TransactionForm({
  today,
  timezone,
  categories,
  accounts,
  showSkip = false,
}: {
  showSkip?: boolean;
  today: string;
  timezone: string;
  categories: CatOpt[];
  accounts: Opt[];
}) {
  const [state, action, pending] = useActionState<FinanceSaveState, FormData>(addTransaction, {});
  const ref = useResetOnOk(state);
  const d = useEntryDate(today, timezone, state.ok ? state.at : undefined);
  const [type, setType] = useState<"expense" | "income">("expense");
  const cats = categories.filter((c) => c.kind === type);

  return (
    <form ref={ref} action={action} className="space-y-3 rounded-lg border border-line p-4 bg-surface shadow-card">
      <div className="flex gap-2">
        {(["expense", "income"] as const).map((t) => (
          <label
            key={t}
            className={`cursor-pointer rounded-md border px-3 py-1 text-sm ${type === t ? "border-accent bg-accent font-medium shadow-sm transition-colors hover:bg-accent-hover text-accent-fg" : "border-edge"}`}
          >
            <input type="radio" name="type" value={t} checked={type === t} onChange={() => setType(t)} className="sr-only" />
            {t === "expense" ? "Expense" : "Income"}
          </label>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <input name="amount" required inputMode="decimal" placeholder="Amount (USD)" className={input} />
        <select name="category_id" defaultValue="" className={input}>
          <option value="">No category</option>
          {cats.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <select name="account_id" defaultValue={accounts[0]?.id ?? ""} className={input}>
          <option value="">Unassigned</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
        <DateBox d={d} />
        <WritingInput area="finance" name="description" placeholder="Description (optional)" className={`${input} col-span-2 sm:col-span-3`} />
        <button disabled={pending} className="rounded-md bg-accent font-medium shadow-sm transition-colors hover:bg-accent-hover px-3 py-2 text-sm text-accent-fg disabled:opacity-50">
          {pending ? "Saving..." : "Add"}
        </button>
        {showSkip && type === "income" && (
          <label className="col-span-2 flex items-center gap-2 text-xs text-muted sm:col-span-4">
            <input type="checkbox" name="skip_saving" value="1" />
            Don&apos;t set aside savings from this one (budget)
          </label>
        )}
        <BackdatedQuestion state={state} pending={pending} kind="transaction" />
      </div>
      <Feedback state={state} ok="Saved." />
    </form>
  );
}

export function AccountForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(addAccount, {});
  const ref = useResetOnOk(state);
  return (
    <form ref={ref} action={action} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <input name="name" required placeholder="Account name" className={input} />
      <select name="kind" defaultValue="checking" className={input}>
        <option value="checking">Checking</option>
        <option value="savings">Savings</option>
        <option value="credit_card">Credit card</option>
        <option value="cash">Cash</option>
        <option value="other">Other</option>
      </select>
      <input name="balance" inputMode="decimal" placeholder="Current balance" className={input} />
      <button disabled={pending} className="rounded-md border border-edge transition-colors hover:bg-subtle px-3 py-2 text-sm disabled:opacity-50">
        Add account
      </button>
      <div className="col-span-2 sm:col-span-4"><Feedback state={state} ok="Account added." /></div>
    </form>
  );
}

export function CategoryForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(addCategory, {});
  const ref = useResetOnOk(state);
  return (
    <form ref={ref} action={action} className="flex flex-wrap gap-2">
      <input name="name" required placeholder="New category" className={`${input} flex-1`} />
      <select name="kind" defaultValue="expense" className={input}>
        <option value="expense">Expense</option>
        <option value="income">Income</option>
      </select>
      <button disabled={pending} className="rounded-md border border-edge transition-colors hover:bg-subtle px-3 py-2 text-sm disabled:opacity-50">
        Add
      </button>
      <div className="w-full"><Feedback state={state} ok="Category added." /></div>
    </form>
  );
}

export function TransferForm({ today, timezone, accounts }: { today: string; timezone: string; accounts: Opt[] }) {
  const [state, action, pending] = useActionState<FinanceSaveState, FormData>(addTransfer, {});
  const ref = useResetOnOk(state);
  const d = useEntryDate(today, timezone, state.ok ? state.at : undefined);
  return (
    <form ref={ref} action={action} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <select name="from_account_id" required defaultValue="" className={input}>
        <option value="" disabled>From account</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </select>
      <select name="to_account_id" required defaultValue="" className={input}>
        <option value="" disabled>To account</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </select>
      <input name="amount" required inputMode="decimal" placeholder="Amount (USD)" className={input} />
      <DateBox d={d} />
      <WritingInput area="finance" name="note" placeholder="Note (optional)" className={`${input} col-span-2 sm:col-span-3`} />
      <button disabled={pending} className="rounded-md bg-accent font-medium shadow-sm transition-colors hover:bg-accent-hover px-3 py-2 text-sm text-accent-fg disabled:opacity-50">
        {pending ? "Moving..." : "Transfer"}
      </button>
      <BackdatedQuestion state={state} pending={pending} kind="transfer" />
      <div className="col-span-2 sm:col-span-4"><Feedback state={state} ok="Transfer saved." /></div>
    </form>
  );
}
