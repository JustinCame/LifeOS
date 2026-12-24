import type { PlanNote } from "../lib/dish/planner";
import type { DishProblem } from "../lib/dish/client";
import { SWIPES_PER_WEEK } from "../lib/dish/swipes";
import type { Dish } from "../lib/dish/useDish";
import { PasscodeForm, PlanView } from "./DishParts";
import { Card, Section } from "./primitives";

const PROBLEMS: Record<Exclude<DishProblem, "no-passcode">, string> = {
  "wrong-passcode": "That passcode was not accepted. Enter it again.",
  offline: "You're offline.",
  format: "The dining site changed its menu format, so the app can't read it.",
  server: "The dining site didn't answer. The app will try again in a few minutes.",
  setup: "The menu service isn't working. Check its settings and storage on Vercel.",
  unknown: "Something went wrong loading the menu.",
};

export default function DishCard({ dish, onOpen }: { dish: Dish; onOpen: () => void }) {
  const { day, problem, result } = dish;
  const plan = result?.plans[0];
  const needsPasscode = problem === "no-passcode" || problem === "wrong-passcode";

  return (
    <div className="mt-[22px]">
      <Section
        title="Today at The Dish"
        meta={`${dish.swipesLeft} ${dish.swipesLeft === 1 ? "swipe" : "swipes"} left`}
      >
        <Card>
          {dish.canUndo && (
            <div className="flex items-center justify-between border-b border-border bg-accent-soft pl-3.5 text-sm text-accent-fg">
              <span role="status">Logged</span>
              <button onClick={() => void dish.undo()} className="min-h-[44px] px-3.5 font-medium">
                Undo
              </button>
            </div>
          )}

          {dish.offerGoals && (
            <div className="border-b border-border px-3.5 py-3 text-sm text-muted">
              Plans use your saved goals ({dish.goals.calories} kcal, {dish.goals.protein}g protein).
              <div className="mt-1 flex gap-4 font-medium">
                <button onClick={() => void dish.acceptGoals()} className="min-h-[44px] text-accent-fg">
                  Use {dish.target.calories} / {dish.target.protein}g
                </button>
                <button onClick={() => void dish.dismissGoals()} className="min-h-[44px] text-muted">
                  Keep mine
                </button>
              </div>
            </div>
          )}

          {needsPasscode && (
            <div className="space-y-2.5 border-b border-border px-3.5 py-3 text-sm text-muted last:border-b-0">
              <p>
                {problem === "wrong-passcode"
                  ? PROBLEMS["wrong-passcode"]
                  : "Enter your menu passcode once to load today's menu."}
              </p>
              <PasscodeForm dish={dish} />
            </div>
          )}

          {problem && !needsPasscode && (
            <div className="border-b border-border px-3.5 py-3 text-sm text-muted last:border-b-0">
              {PROBLEMS[problem]}
              {day && ` Showing the menu saved ${savedAge(day.fetchedAt)}.`}
            </div>
          )}

          {!day && !problem && (
            <div className="px-3.5 py-4 text-sm text-muted">Loading today's menu…</div>
          )}

          {day && result?.note && (
            <div className="px-3.5 py-3 text-sm text-muted">{noteText(result.note, dish)}</div>
          )}
          {day && plan && (
            <div className={result?.note ? "border-t border-border" : ""}>
              <PlanView plan={plan} dish={dish} />
            </div>
          )}
          {!needsPasscode && (day || problem) && (
            <button
              onClick={onOpen}
              className="flex min-h-[48px] w-full items-center justify-between border-t border-border px-3.5 text-left text-sm font-medium text-accent-fg hover:bg-surface-2"
            >
              {!day?.meals.length
                ? "Swipes and passcode"
                : result && result.plans.length > 1
                  ? "Backup plans and full menu"
                  : "Full menu"}
              <span className="text-subtle">›</span>
            </button>
          )}
        </Card>
      </Section>
    </div>
  );
}

function noteText(note: Exclude<PlanNote, null>, dish: Dish): string {
  switch (note) {
    case "closed": {
      const c = dish.day?.closure;
      if (!c?.reopens) return "The Dish is closed today.";
      const reopens = new Date(`${c.reopens}T12:00:00`).toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
      return `The Dish is closed for ${c.name}. Normal hours are due back ${reopens}.`;
    }
    case "over":
      return "The Dish has finished serving for today.";
    case "no-menu":
      return "There isn't enough menu information to plan a meal at The Dish yet.";
    case "no-swipes":
      return `You've used all ${SWIPES_PER_WEEK} swipes this week. They reset on Monday.`;
    case "full":
      return "You've already eaten enough today that there's no room for a Dish meal.";
    case "dish-done":
      return "Your Dish meal is logged.";
  }
}

function savedAge(at: number): string {
  const minutes = Math.max(0, Math.round((new Date().getTime() - at) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
}
