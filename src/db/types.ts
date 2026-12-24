// Domain types for Life OS Dexie database.
// Field shapes are deliberately permissive so AI-generated entries can fill
// what they know without rejecting the write.

export type Priority = 'low' | 'med' | 'high'
export type TaskStatus = 'pending' | 'in_progress' | 'completed'
export type TaskSource = 'manual' | 'email' | 'calendar' | 'ai'

export interface Settings {
  key: string
  value: unknown
  updatedAt: number
}

export interface Task {
  id?: number
  title: string
  description?: string
  dueDate?: number
  priority: Priority
  status: TaskStatus
  source: TaskSource
  calendarEventId?: string
  emailId?: string
  goalId?: number
  tags?: string[]
  createdAt: number
  completedAt?: number
}

export interface WorkoutSet {
  reps: number
  weight: number
  rpe?: number // 1-10 rate of perceived exertion
  restSec?: number
  completedAt?: number // undefined = not yet performed
}

// A single exercise as logged within a workout. References an Exercise from
// the library by id, but snapshots the name so renames/deletes don't rewrite
// history.
export interface WorkoutExercise {
  exerciseId?: number
  exerciseName: string
  sets: WorkoutSet[]
  notes?: string
  // Optional target prescription, copied from a template at run time so the
  // user sees what they're aiming for while logging.
  targetSets?: number
  repLow?: number
  repHigh?: number
  // Alternative exercise names for the "Swap" affordance in the live
  // session. Carried through from the template.
  alternatives?: string[]
  // Original name if this slot was swapped mid-session.
  swappedFrom?: string
}

export interface Workout {
  id?: number
  date: number
  name: string
  exercises: WorkoutExercise[]
  durationSec?: number
  notes?: string
  aiSummary?: string
  startedAt: number
  completedAt?: number // undefined = workout in progress
  createdAt: number
}

// Exercise library entry. Reusable across workouts.
export type EquipmentType =
  | 'barbell'
  | 'dumbbell'
  | 'machine'
  | 'cable'
  | 'bodyweight'
  | 'cardio'
  | 'other'

export interface Exercise {
  id?: number
  name: string
  muscleGroups: string[]
  equipment: EquipmentType
  unilateral?: boolean
  notes?: string
  isCustom: boolean
  createdAt: number
  lastUsedAt?: number
  useCount: number
}

// One exercise inside a template. Carries an optional target prescription
// (sets, rep range, rest, form notes). All target fields are optional —
// templates created by hand may have none, imported programs fill them in.
export interface WorkoutTemplateExercise {
  exerciseId: number
  exerciseName: string
  targetSets?: number
  repLow?: number
  repHigh?: number
  restSec?: number
  notes?: string
  alternatives?: string[]
}

// A reusable workout template — a name + the list of exercises that belong to
// it. Target sets/reps/rest are optional per exercise; actual weights are
// always filled in at run time.
export interface WorkoutTemplate {
  id?: number
  name: string
  exercises: WorkoutTemplateExercise[]
  notes?: string
  createdAt: number
  lastUsedAt?: number
  useCount: number
}

// A logged cardio session — kept separate from strength workouts since it
// doesn't fit the sets/reps/weight model.
export type CardioKind = 'liss' | 'hiit'

export interface CardioSession {
  id?: number
  date: number
  kind: CardioKind
  durationMin: number
  modality?: string // free-text: "incline walk", "bike", "rower", "stairmaster"
  notes?: string
  createdAt: number
}

export interface Macros {
  calories: number
  protein: number
  carbs: number
  fat: number
}

export interface Meal {
  id?: number
  date: number
  type: 'breakfast' | 'lunch' | 'dinner' | 'snack'
  description: string
  items?: { name: string; amount?: string }[]
  macros: Macros
  source: 'manual' | 'plan' | 'ai'
  createdAt: number
}

// A reusable food in the user's library — defines per-serving macros.
export interface Food {
  id?: number
  name: string
  brand?: string
  servingSize: string // free-text: "1 cup", "100 g", "1 medium"
  servingGrams?: number // optional gram-equivalent for normalization
  macros: Macros // macros for ONE serving
  notes?: string
  // UPC / EAN barcode if the food was scanned or imported from a barcode
  // lookup. Indexed in Dexie so future scans hit the library directly
  // instead of creating duplicates.
  barcode?: string
  createdAt: number
  lastUsedAt?: number
  useCount: number
}

// A logged food entry on a specific day + meal slot. Macros are denormalized
// (snapshotted at log time) so editing or deleting the source food doesn't
// rewrite history.
//
// Either foodId or recipeId is set — foodId for entries sourced from the
// food library (the common case), recipeId when the user logs a whole recipe
// as a single entry. foodName holds the display name in both cases.
export interface MealEntry {
  id?: number
  date: number // start-of-day timestamp
  type: 'breakfast' | 'lunch' | 'dinner' | 'snack'
  foodId?: number
  recipeId?: number
  foodName: string
  servings: number
  macros: Macros // already scaled by servings
  notes?: string
  createdAt: number
  logId?: string // shared by every row written by one dining hall tap
  // Set only on food eaten at the dining hall.
  dish?: DishEntryRef
}

/* -------------------- Dining hall (The Dish) -------------------- */

export type DishPeriod = 'breakfast' | 'brunch' | 'lunch' | 'dinner'

export interface DishEntryRef {
  date: string // New York calendar date, YYYY-MM-DD
  period: DishPeriod
  itemKey: string
  est?: boolean // nutrition was typed in, not listed on the menu
}

// null means the menu did not list the value. Never treat it as 0.
export interface DishMacros {
  calories: number | null
  protein: number | null
  carbs: number | null
  fat: number | null
}

export interface DishItem {
  key: string // SKU of the exact serving size
  name: string
  stationId: number
  servingSize: string
  macros: DishMacros // one listed serving
}

export interface DishStation {
  id: number
  name: string
}

export interface DishMeal {
  period: DishPeriod
  open: number // minutes after midnight, New York
  close: number
  stations: DishStation[]
  items: DishItem[]
}

export interface DishDay {
  date: string // YYYY-MM-DD, primary key
  fetchedAt: number
  meals: DishMeal[] // open meals only; empty when the hall is closed
  closure?: { name: string; reopens?: string }
}

// What the user marked "Not there". Entries are `${period}:${key or id}`.
export interface DishChoices {
  date: string // primary key
  hiddenItems: string[]
  hiddenStations: string[]
}

export interface SwipeUse {
  id?: number
  weekStart: string // Monday, YYYY-MM-DD
  date: string
  period: string // a DishPeriod, or `manual-<timestamp>` for a correction
  createdAt: number
}

// One ingredient inside a recipe. Snapshots foodName + per-serving macros so
// editing or deleting the source food later doesn't retroactively change what
// the recipe totals. `servings` is how many servings of that food the recipe
// calls for (e.g., "2 eggs" = 2 servings of the "1 egg" food).
export interface RecipeIngredient {
  foodId: number
  foodName: string
  servings: number
  macrosPerServing: Macros // snapshot at add time
}

// A user-defined recipe = a bundle of ingredients that can be logged as one
// meal entry. `yields` is the number of servings the whole recipe makes so a
// user cooking a 4-serving pot of chili can log 1 serving at a time later.
export interface Recipe {
  id?: number
  name: string
  ingredients: RecipeIngredient[]
  yields: number // how many servings the whole recipe makes; must be > 0
  notes?: string
  createdAt: number
  lastUsedAt?: number
  useCount: number
}

export interface Transaction {
  id?: number
  date: number
  amount: number
  merchant?: string
  description: string
  category?: string
  account?: string
  source: 'email' | 'manual'
  emailId?: string
  createdAt: number
}

// Habit kinds:
//   binary   — done / not done (default; brushed teeth)
//   count    — accumulate toward a target (pages read)
//   duration — accumulate time toward a target (minutes meditated)
//   avoid    — the goal is to keep a "0" (no soda). "No entry" counts as kept.
export type HabitKind = 'binary' | 'count' | 'duration' | 'avoid'

// Scheduling modes:
//   daily     — every day is a scheduled day
//   weekdays  — only specific weekdays (0=Sun … 6=Sat)
//   perWeek   — hit N times per ISO week, any days
export type HabitSchedule =
  | { mode: 'daily' }
  | { mode: 'weekdays'; days: number[] }
  | { mode: 'perWeek'; perWeek: number }

export interface Habit {
  id?: number
  name: string
  kind: HabitKind
  target?: number // count / duration only
  unit?: string   // 'pages', 'min', … count / duration only
  schedule: HabitSchedule
  streak: number
  longestStreak: number
  createdAt: number
  archivedAt?: number
  // Optional single glyph shown inside the small ring on the Today screen so
  // habits are distinguishable at a glance. Falls back to a completion
  // checkmark when unset and the habit is done.
  emoji?: string
  // Optional link to an external data source. When set, the habit's daily
  // completion is derived from that source (water/sleep meeting the goal, or
  // a workout completed today). Toggling a water/sleep-linked habit ON also
  // fills the linked log to its goal. Only meaningful on binary habits.
  linkedMetric?: 'water' | 'sleep' | 'workout'
  // When set, this habit sorts above unpinned habits on the Habits screen.
  // Timestamp so multiple pinned habits order by most-recently-pinned first.
  pinnedAt?: number
  // Vacation / hiatus ranges. Days that fall in any range are treated as
  // rest days by streak + consistency (they don't count for or against you)
  // and rendered in the pause color on the heatmap. The last range having
  // no `end` means the habit is currently paused.
  pauseRanges?: { start: number; end?: number }[]
}

// One entry per habit per day — replaces the old `history: number[]` array on
// Habit so we can express partial progress. Target is snapshotted at log time
// so a raised bar tomorrow doesn't retroactively demote yesterday's success.
export interface HabitEntry {
  id?: number
  habitId: number
  date: number  // startOfDay ms
  value: number // count / duration: amount. binary / avoid: 0 or 1
  target: number
  note?: string
  createdAt: number
}

export interface Milestone {
  title: string
  completed: boolean
  completedAt?: number
}

export type GoalTerm = 'short' | 'mid' | 'long'

export interface Goal {
  id?: number
  title: string
  description?: string
  term: GoalTerm
  targetDate?: number
  milestones?: Milestone[]
  progress: number
  status: 'active' | 'completed' | 'paused'
  createdAt: number
  completedAt?: number
}

export interface GoalJournalEntry {
  id?: number
  goalId: number
  text: string
  createdAt: number
}

export interface HealthLog {
  id?: number
  date: number
  type: 'sleep' | 'water' | 'weight' | 'mood' | 'energy' | 'other'
  value: number
  unit?: string
  notes?: string
  createdAt: number
  // Sleep-only detail — full wall-clock timestamps for bedtime + wake.
  // When present, `value` (duration in hours) is derived from these and
  // kept in sync so insights and displays that already read `value` keep
  // working unchanged. Legacy rows without these fields still work fine.
  bedtimeMs?: number
  wakeMs?: number
}

export interface ChatMessage {
  id?: number
  conversationId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  contextSnapshot?: unknown
  createdAt: number
}

export interface CachedBrief {
  id?: number
  type: 'morning' | 'evening' | 'weekly'
  date: string
  content: string
  createdAt: number
}

export interface CalendarEvent {
  id: string
  title: string
  start: string
  end: string
  location?: string
  description?: string
}

// Short reflective journal entry keyed to a single day. Text is optional
// (tags without a note are fine); tags are optional too (note without tags
// is fine). Written by the "What did you do today?" prompt on Home.
export interface DailyLog {
  id?: number
  date: number // startOfDay ms — unique across daily_logs (one per day)
  text: string
  tags: string[]
  createdAt: number
  updatedAt: number
}

// Freeform notes — simple title + body, auto-saved as you type.
// Optional metadata:
//   pinnedAt   — timestamp when pinned. Pinned notes float above the rest
//                on the Notes screen. `undefined` = not pinned.
//   archivedAt — timestamp when archived (soft delete). Archived notes
//                stop showing in the main list; they can be restored or
//                permanently deleted from a collapsible section at the
//                bottom of the screen.
//   tags       — string keys from lib/dailyLog.DAILY_TAGS. Shared palette
//                with the daily-log prompt so a "Work" tag reads the same
//                across surfaces.
export interface Note {
  id?: number
  title: string
  body: string
  createdAt: number
  updatedAt: number
  pinnedAt?: number
  archivedAt?: number
  tags?: string[]
}

// -------- Passive insight layer --------
// Coach who "authored" the insight; matches CoachKey in lib/coaches.ts.
export type InsightCoach = 'home' | 'fitness' | 'macros' | 'goals' | 'health'

// new     — never displayed to the user
// seen    — rendered but not acted on
// dismissed — user tapped dismiss (or accepted+ran an action, then dismissed)
// accepted — user tapped an accept-style action
export type InsightStatus = 'new' | 'seen' | 'dismissed' | 'accepted'

// info    — quiet observation
// notable — worth acting on today
// urgent  — worth pushing (see api/push.ts insight branch)
export type InsightSeverity = 'info' | 'notable' | 'urgent'

export interface InsightAction {
  label: string             // "Swap to 190 lb", "Log it", "Move to 7pm"
  kind: 'navigate' | 'mutate' | 'dismiss' | 'snooze'
  payload?: Record<string, unknown>
}

export interface Insight {
  id?: number
  coach: InsightCoach
  kind: string              // trigger id, e.g. 'macro_gap', 'lift_stalled'
  date: number              // startOfDay ms this insight belongs to
  subjectKey?: string       // e.g. exercise id, habit id — for per-entity dedupe
  title: string             // <= 60 chars, rendered bold
  body: string              // 1-3 sentences, no markdown headers
  actions: InsightAction[]
  severity: InsightSeverity
  status: InsightStatus
  // sha256 of trigger.id + subjectKey + stable-stringified slice. Primary
  // cost guard — engine skips model calls when a matching hash exists.
  inputHash: string
  model: string             // e.g. 'claude-haiku-4-5', 'fake' for hardcoded
  surface: string           // component slot: 'home_top', 'macros_header', ...
  createdAt: number
  updatedAt: number
}
