import { useEffect, useState } from "react";
import type { DishItem, DishMeal, DishPeriod, Macros } from "../db/types";
import { hasMacros, isHidden } from "../lib/dish/planner";
import { SWIPES_PER_WEEK } from "../lib/dish/swipes";
import { formatMinutes } from "../lib/dish/time";
import type { Dish } from "../lib/dish/useDish";
import { LogButton, MacroText, PasscodeForm, PeriodName, PlanView } from "./DishParts";
import { Card } from "./primitives";

const TRANSITION_MS = 280;

export default function DishSheet({ dish, onClose }: { dish: Dish; onClose: () => void }) {
  const plans = dish.result?.plans.filter((p) => p.dish) ?? [];
  const meals = dish.day?.meals ?? [];
  const [tab, setTab] = useState<"plans" | "menu">(
    plans.length > 0 || meals.length === 0 ? "plans" : "menu",
  );
  const [label, setLabel] = useState<string>("A");
  const [period, setPeriod] = useState<DishPeriod | null>(null);
  const [changing, setChanging] = useState(false);

  const plan = plans.find((p) => p.label === label) ?? plans[0];
  const meal =
    meals.find((m) => m.period === period) ??
    meals.find((m) => dish.minutes < m.close) ??
    meals.at(-1);

  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const close = () => {
    setShown(false);
    window.setTimeout(onClose, TRANSITION_MS);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div
        onClick={close}
        className={`absolute inset-0 z-40 bg-black/45 transition-opacity duration-200 ${
          shown ? "opacity-100" : "opacity-0"
        }`}
      />
      <div
        role="dialog"
        aria-label="The Dish"
        className={`absolute inset-x-0 bottom-0 z-40 flex h-[88%] flex-col rounded-t-[28px] border-t border-border bg-bg shadow-[0_-20px_40px_rgb(0_0_0/0.32)] transition-transform duration-300 ${
          shown ? "translate-y-0" : "translate-y-full"
        }`}
        style={{ transitionTimingFunction: "cubic-bezier(0.32, 0.72, 0.2, 1)" }}
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-[2px] bg-border-strong" />
        <div className="flex items-center justify-between px-[18px] pb-1 pt-2">
          <span className="text-sm font-medium uppercase tracking-[0.04em] text-muted">The Dish</span>
          <button onClick={close} className="min-h-[44px] px-1.5 text-base text-accent-fg">
            Done
          </button>
        </div>

        {dish.canUndo && (
          <div className="mx-[18px] mb-2 flex items-center justify-between rounded-[10px] bg-accent-soft pl-3 text-sm text-accent-fg">
            <span role="status">Logged</span>
            <button onClick={() => void dish.undo()} className="min-h-[44px] px-3 font-medium">
              Undo
            </button>
          </div>
        )}

        <div className="flex gap-2 px-[18px] pb-3">
          <Chip active={tab === "plans"} onClick={() => setTab("plans")}>
            Plans
          </Chip>
          {meals.length > 0 && (
            <Chip active={tab === "menu"} onClick={() => setTab("menu")}>
              Menu
            </Chip>
          )}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-[18px] pb-8">
          {tab === "plans" && (
            <>
              {plans.length > 1 && (
                <div className="flex gap-2">
                  {plans.map((p) => (
                    <Chip key={p.label} active={p === plan} onClick={() => setLabel(p.label)}>
                      {p.label} · <PeriodName period={p.dish!.period} />
                    </Chip>
                  ))}
                </div>
              )}
              {plan ? (
                <Card>
                  <PlanView plan={plan} dish={dish} />
                </Card>
              ) : (
                <p className="text-sm text-muted">No Dish meal to plan right now.</p>
              )}
              <p className="text-xs leading-relaxed text-muted">
                Plans count Dish food as 10% more calories and 10% less protein, in case portions run
                off. Your log keeps the listed numbers.
              </p>
              <Swipes dish={dish} />
              {changing ? (
                <PasscodeForm dish={dish} onSaved={() => setChanging(false)} />
              ) : (
                <button onClick={() => setChanging(true)} className="min-h-[44px] text-sm text-muted">
                  Change menu passcode
                </button>
              )}
            </>
          )}

          {tab === "menu" && (
            <>
              <div className="flex flex-wrap gap-2">
                {meals.map((m) => (
                  <Chip key={m.period} active={m === meal} onClick={() => setPeriod(m.period)}>
                    <PeriodName period={m.period} />
                  </Chip>
                ))}
              </div>
              {meal && <Menu key={meal.period} meal={meal} dish={dish} />}
            </>
          )}
        </div>
      </div>
    </>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-[44px] rounded-[10px] border px-3.5 text-sm ${
        active
          ? "border-accent bg-accent-soft text-accent-fg"
          : "border-border bg-surface text-fg hover:border-border-strong"
      }`}
    >
      {children}
    </button>
  );
}

function Swipes({ dish }: { dish: Dish }) {
  return (
    <div className="flex items-center justify-between rounded-[16px] border border-border bg-surface py-1 pl-3.5 pr-1.5">
      <span className="text-sm text-fg">Swipes left this week</span>
      <div className="flex items-center">
        <button
          onClick={() => void dish.correctSwipes(1)}
          disabled={dish.swipesLeft === 0}
          aria-label="One fewer swipe left"
          className="h-11 w-11 text-xl text-muted disabled:opacity-30"
        >
          −
        </button>
        <span className="w-5 text-center font-mono text-base">{dish.swipesLeft}</span>
        <button
          onClick={() => void dish.correctSwipes(-1)}
          disabled={dish.swipesLeft >= SWIPES_PER_WEEK}
          aria-label="One more swipe left"
          className="h-11 w-11 text-xl text-muted disabled:opacity-30"
        >
          +
        </button>
      </div>
    </div>
  );
}

function Menu({ meal, dish }: { meal: DishMeal; dish: Dish }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  return (
    <>
      <p className="font-mono text-xs text-muted">
        {formatMinutes(meal.open)} to {formatMinutes(meal.close)}
      </p>
      {meal.items.length === 0 && (
        <p className="text-sm text-muted">No menu has been posted for this meal yet.</p>
      )}
      {meal.stations.map((station) => {
        const gone = dish.choices?.hiddenStations.includes(`${meal.period}:${station.id}`) ?? false;
        return (
          <section key={station.id}>
            <div className="mx-1.5 flex items-center justify-between">
              <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-muted">
                {station.name}
              </h3>
              <button
                onClick={() => void dish.toggleStation(meal.period, station.id)}
                aria-label={gone ? `${station.name} is there` : `${station.name} is not there`}
                className="min-h-[44px] text-xs text-muted hover:text-fg"
              >
                {gone ? "Bring back" : "Not there"}
              </button>
            </div>
            {!gone && (
              <Card>
                {meal.items
                  .filter((i) => i.stationId === station.id)
                  .map((item) => (
                    <MenuItem
                      key={item.key}
                      item={item}
                      meal={meal}
                      dish={dish}
                      open={openKey === `${station.id}:${item.key}`}
                      onToggle={() =>
                        setOpenKey((k) =>
                          k === `${station.id}:${item.key}` ? null : `${station.id}:${item.key}`,
                        )
                      }
                    />
                  ))}
              </Card>
            )}
          </section>
        );
      })}
    </>
  );
}

function MenuItem({
  item,
  meal,
  dish,
  open,
  onToggle,
}: {
  item: DishItem;
  meal: DishMeal;
  dish: Dish;
  open: boolean;
  onToggle: () => void;
}) {
  const known = hasMacros(item);
  const gone = isHidden(dish.choices, meal.period, item);
  const log = (logId: string, servings: number, macros: Macros, est = false) =>
    dish.log({
      logId,
      dish: {
        period: meal.period,
        lines: [{ key: item.key, name: item.name, servings, macros, est }],
      },
    });

  return (
    <div className="border-t border-border first:border-t-0">
      <div className="flex items-center gap-2 py-1.5 pl-3.5 pr-2">
        <button
          onClick={onToggle}
          aria-expanded={open}
          className={`min-h-[44px] min-w-0 flex-1 text-left ${gone ? "opacity-50" : ""}`}
        >
          <div className="text-base leading-tight text-fg">{item.name}</div>
          <div className="mt-0.5 font-mono text-xs text-muted">
            {item.servingSize} · {known ? <MacroText m={item.macros} /> : <PartlyListed item={item} />}
          </div>
        </button>
        {gone ? (
          <button
            onClick={() => void dish.toggleItem(meal.period, item)}
            className="min-h-[44px] px-2 text-xs text-muted"
          >
            Bring back
          </button>
        ) : known ? (
          <LogButton
            label="Log"
            ariaLabel={`Log one serving of ${item.name}`}
            onLog={(id) => log(id, 1, item.macros as Macros)}
          />
        ) : (
          <button
            onClick={onToggle}
            aria-label={`Enter numbers for ${item.name}`}
            className="min-h-[44px] px-2 text-sm text-accent-fg"
          >
            Add info
          </button>
        )}
      </div>
      {open && !gone && (
        <ItemDetail
          item={item}
          onLog={(id, servings, macros) => log(id, servings, macros, !known)}
          onGone={() => void dish.toggleItem(meal.period, item)}
        />
      )}
    </div>
  );
}

function PartlyListed({ item }: { item: DishItem }) {
  const { calories, protein } = item.macros;
  const parts = [];
  if (calories !== null) parts.push(`${Math.round(calories)} kcal`);
  if (protein !== null) parts.push(`P${Math.round(protein)}`);
  return <>est. {parts.length > 0 ? `· ${parts.join(" ")} listed` : "· nutrition not listed"}</>;
}

const FIELDS: { key: keyof Macros; label: string }[] = [
  { key: "calories", label: "Calories" },
  { key: "protein", label: "Protein (g)" },
  { key: "carbs", label: "Carbs (g)" },
  { key: "fat", label: "Fat (g)" },
];

function ItemDetail({
  item,
  onLog,
  onGone,
}: {
  item: DishItem;
  onLog: (logId: string, servings: number, macros: Macros) => Promise<void>;
  onGone: () => void;
}) {
  const [servings, setServings] = useState(1);
  const [typed, setTyped] = useState<Partial<Record<keyof Macros, string>>>({});
  const missing = FIELDS.filter((f) => item.macros[f.key] === null);
  const value = (key: keyof Macros) => item.macros[key] ?? parseFloat(typed[key] ?? "");
  const macros: Macros = {
    calories: value("calories"),
    protein: value("protein"),
    carbs: value("carbs"),
    fat: value("fat"),
  };
  const valid = Object.values(macros).every((v) => Number.isFinite(v) && v >= 0);

  return (
    <div className="space-y-3 px-3.5 pb-3">
      {missing.length > 0 && (
        <>
          <p className="text-xs text-muted">
            The menu doesn't list everything. Enter your estimate for one serving.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {missing.map((f) => (
              <label key={f.key} className="block text-xs text-muted">
                {f.label}
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={typed[f.key] ?? ""}
                  onChange={(e) => setTyped((t) => ({ ...t, [f.key]: e.target.value }))}
                  className="mt-1 min-h-[44px] w-full rounded-[10px] border border-border bg-bg px-3 text-base text-fg outline-none"
                />
              </label>
            ))}
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-[10px] border border-border">
          <button
            onClick={() => setServings((s) => Math.max(0.5, s - 0.5))}
            aria-label="Fewer servings"
            className="h-11 w-11 text-xl text-muted"
          >
            −
          </button>
          <span className="w-9 text-center font-mono text-base">{servings}×</span>
          <button
            onClick={() => setServings((s) => Math.min(10, s + 0.5))}
            aria-label="More servings"
            className="h-11 w-11 text-xl text-muted"
          >
            +
          </button>
        </div>
        <LogButton
          primary
          label={`Log ${servings}×`}
          disabled={!valid}
          onLog={(id) => onLog(id, servings, macros)}
        />
        <button onClick={onGone} className="ml-auto min-h-[44px] px-2 text-sm text-muted">
          Not there
        </button>
      </div>
    </div>
  );
}
