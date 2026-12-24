import { useRef, useState } from "react";
import type { DishPeriod, Macros } from "../db/types";
import type { DayPlan, PlanLine } from "../lib/dish/planner";
import type { Dish } from "../lib/dish/useDish";

const PERIOD_LABELS: Record<DishPeriod, string> = {
  breakfast: "Breakfast",
  brunch: "Brunch",
  lunch: "Lunch",
  dinner: "Dinner",
};

export function PeriodName({ period }: { period: DishPeriod }) {
  return <>{PERIOD_LABELS[period]}</>;
}

export function MacroText({ m }: { m: Macros }) {
  return (
    <>
      {Math.round(m.calories)} kcal · P{Math.round(m.protein)} C{Math.round(m.carbs)} F
      {Math.round(m.fat)}
    </>
  );
}

// Saving takes a few milliseconds but a human double tap takes a few hundred,
// so the button stays locked for a moment after a log.
const DOUBLE_TAP_MS = 700;

// One id per intended log: retrying after an error reuses it, so logDish can
// never write the same tap twice.
export function LogButton({
  label,
  onLog,
  primary = false,
  disabled = false,
  ariaLabel,
}: {
  label: string;
  onLog: (logId: string) => Promise<void>;
  primary?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const id = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    id.current ??= crypto.randomUUID();
    try {
      await onLog(id.current);
      id.current = null;
      await new Promise((done) => setTimeout(done, DOUBLE_TAP_MS));
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={run}
      disabled={busy || disabled}
      aria-label={ariaLabel}
      className={`min-h-[44px] rounded-[10px] px-3 text-sm font-medium disabled:opacity-50 ${
        primary
          ? "bg-accent text-[#0a160d]"
          : "border border-border bg-surface text-fg hover:border-border-strong"
      }`}
    >
      {label}
    </button>
  );
}

export function PlanView({ plan, dish }: { plan: DayPlan; dish: Dish }) {
  const meal = plan.dish;
  const stationName = (id?: number) =>
    dish.day?.meals.find((m) => m.period === meal?.period)?.stations.find((s) => s.id === id)?.name;

  // A good Dish meal with the rest of the day still open is not a miss.
  const over = plan.total.calories > dish.goals.calories * 1.1;
  const onTrack = !over && (meal ? meal.hits : true);

  return (
    <div>
      {!plan.hits && !onTrack && (
        <div className="border-b border-border bg-pause-soft px-3.5 py-2.5 text-sm text-fg">
          Closest plan misses today's goal: {gapText(plan, dish)}
          {plan.total.calories <= dish.goals.calories && " short"}.
        </div>
      )}
      {meal && (
        <>
          <PlanHeading
            title={<PeriodName period={meal.period} />}
            detail={`${meal.counted.calories} kcal · ${meal.counted.protein}g protein, padded`}
          />
          {meal.lines.map((l) => (
            <Line key={l.key} line={l} detail={stationName(l.stationId)}>
              <button
                type="button"
                onClick={() => void dish.toggleItem(meal.period, l)}
                aria-label={`${l.name} is not there`}
                className="min-h-[44px] flex-shrink-0 px-1.5 text-xs text-muted hover:text-fg"
              >
                Not there
              </button>
            </Line>
          ))}
        </>
      )}
      {plan.own.length > 0 && (
        <>
          <PlanHeading title="From your foods" detail="Rest of the day" />
          {plan.own.map((l) => (
            <Line key={l.key} line={l} />
          ))}
        </>
      )}
      {!plan.hits && onTrack && (
        <div className="px-3.5 pb-3 pt-2 text-sm text-muted">
          {meal || plan.own.length > 0 ? "Still to eat after this" : "Still to eat today"}:{" "}
          {gapText(plan, dish)}.
          {plan.own.length === 0 && " Save foods to your library and they'll be planned here."}
        </div>
      )}
      {(meal || plan.own.length > 0) && (
        <div className="grid grid-cols-2 gap-2 border-t border-border px-3.5 py-3">
          {meal && (
            <LogButton
              primary
              label={`Log ${meal.period}`}
              onLog={(logId) => dish.log({ logId, dish: { period: meal.period, lines: meal.lines } })}
            />
          )}
          {plan.own.length > 0 && (
            <LogButton
              primary={!meal}
              label={meal ? "Log whole day" : "Log these"}
              onLog={(logId) =>
                dish.log({
                  logId,
                  own: plan.own,
                  ...(meal ? { dish: { period: meal.period, lines: meal.lines } } : {}),
                })
              }
            />
          )}
        </div>
      )}
    </div>
  );
}

function gapText(plan: DayPlan, dish: Dish): string {
  const over = plan.total.calories - dish.goals.calories;
  const parts = [];
  if (plan.left.protein > 0) parts.push(`${plan.left.protein}g protein`);
  if (plan.left.calories > 0) parts.push(`${plan.left.calories} kcal`);
  const gap = parts.join(" and ");
  if (over <= 0) return gap;
  return gap ? `${gap} short, ${over} kcal over` : `${over} kcal over`;
}

function PlanHeading({ title, detail }: { title: React.ReactNode; detail: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-t border-border px-3.5 pb-1 pt-3 first:border-t-0">
      <span className="text-sm font-medium text-fg">{title}</span>
      <span className="font-mono text-xs text-muted">{detail}</span>
    </div>
  );
}

function Line({
  line,
  detail,
  children,
}: {
  line: PlanLine;
  detail?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 px-3.5 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="text-base leading-tight text-fg">
          {line.servings}× {line.name}
        </div>
        <div className="mt-0.5 font-mono text-xs text-muted">
          {detail ? `${detail} · ` : ""}
          {line.servingSize} each · <MacroText m={line.macros} />
        </div>
      </div>
      {children}
    </div>
  );
}

export function PasscodeForm({ dish, onSaved }: { dish: Dish; onSaved?: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    await dish.setPasscode(value);
    setBusy(false);
    setValue("");
    onSaved?.();
  };
  return (
    <form onSubmit={save} className="flex gap-2">
      <input
        type="password"
        autoComplete="off"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Menu passcode"
        aria-label="Menu passcode"
        className="min-h-[44px] min-w-0 flex-1 rounded-[10px] border border-border bg-bg px-3 text-base outline-none placeholder:text-subtle"
      />
      <button
        type="submit"
        disabled={!value.trim() || busy}
        className="min-h-[44px] rounded-[10px] bg-accent px-4 text-sm font-medium text-[#0a160d] disabled:opacity-50"
      >
        Save
      </button>
    </form>
  );
}
