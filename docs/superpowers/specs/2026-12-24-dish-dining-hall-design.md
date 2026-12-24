# The Dish in Macros: design

- Date: 2026-12-24
- Status: Approved by the user at summary level; detailed here
- **Base branch:** main
- Scope: read today's menu for one dining hall, build a deterministic meal plan, log it in one tap.

## 1. Problem
The menu site loads with JavaScript and hides macros behind clicks, so planning around macros by hand is slow.

## 2. Goals
1. With a passcode saved, the Macros tab shows Plan A for today with no taps.
2. The menu is browsable by meal and station with calories, protein, carbs and fat.
3. One tap logs an item, a Dish meal, or the whole day plan. Servings stay editable.
4. Plans change when today's log changes, or when an item/station is marked "Not there".
5. Existing data survives the upgrade, and new tables are in backup and restore.

## 3. Non-goals
Exchanges, school dollars, notifications, AI wording, future-day planning, more than one swipe meal planned per day.

## 4. Rules (constants in `src/lib/dish/planner.ts`)
- Goals come from `getMacroGoal`. Defaults become 2100 kcal, 180 P, 200 C, 65 F. If saved calories/protein goals differ from 2100/180, the card offers a switch (writes with `setMacroGoal`) that can be dismissed. Never automatic.
- Padding: Dish calories x1.10, Dish protein x0.90, for planning only. Logged rows keep listed numbers. Non-Dish foods are not padded.
- Dish target = min(55% of the day goal, what remains today).
- Max 3 servings for a main protein (>=10 g protein and >=25% of calories from protein per serving), 2 for others, whole servings only, at most 5 items and 3 stations.
- A plan "hits" when padded protein >=95% of target and padded calories are within 10%. Otherwise the card says at the top that it misses, by how much, and still shows the closest plan. When the Dish meal hits but the rest of the day is unfilled, it shows what is still to eat below the plan instead.
- Plan A: best-scoring remaining open meal. Plan B: same meal with no station in common with A. Plan C: best plan at a different remaining meal. Omit any that cannot be built or that reach less than half the protein target.
- Rest of day: same search over `db.foods` and `db.recipes` (max 2 servings, 4 items). If it cannot fill the gap, show the remaining numbers. Never invent food.
- Items missing any of calories/protein/carbs/fat are "est.", never planned, and need typed numbers before logging. A missing value is null, never 0.
- Swipes: 5 per week, week starts Monday in New York. The first Dish log for a date+meal uses one. While a swipe meal is in progress, only that meal is planned, for what is left of its target. After it, only own foods are planned. At 0 swipes, no Dish plan; the menu stays visible.

## 5. Data
### 5.1 Upstream (observed 2026-12-24)
GraphQL GET. `getLocation(campusUrlKey, locationUrlKey)` gives stations (`commerceAttributes.children`), `meal_periods` and `aemAttributes.hoursOfOperation.schedule`. `getLocationRecipes(..., date, mealPeriod, viewType: DAILY)` gives items. `mealPeriod` is required in practice. Past dates are empty. Items may exist on closed days, so hours always win.
- Station membership: `locationRecipesMap.dateSkuMap[].stations[].skus.{simple[], configurable[{sku, variants[]}]}`.
- Configurable items: attribute `configurable_option_attributes` is a JSON string keyed by option id; each value has `sku` and string macros. Serving size is the matching `options[].values[].title`. Only variants listed for the station count. Skip `is_bulk` and `is_hide_from_web_menu`.
- Simple items: macros are plain attributes, plus `serving_size` / `serving_fraction` / `serving_unit`.
- Hours strings: `Mo-Su 09:00-11:00`, `We-Sa off; Su 16:00-19:00`, or empty. A special schedule covering the date beats Standard (shortest range wins). A weekday no rule covers is closed.
### 5.2 Proxy: `GET /api/dish?date=YYYY-MM-DD`
Self-contained file, same shape as `api/queue-push.ts`. Requires `Authorization: Bearer <DISH_PROXY_SECRET>`, compared in constant time; 500 if the env var is unset. Date must be yesterday, today or tomorrow in New York. Location is hard-coded; no caller input reaches the upstream URL except the validated date. `DISH_UPSTREAM_KEY` env holds the site's public key. Upstream calls run one after another with an 8 s timeout. Response is trimmed (no ingredients, images or prices) so it fits KV's 1 MB value limit. KV cache `dish:v1:<date>` for 6 h, or 30 min when an open day has no items. Response header `cache-control: private, no-store`. Upstream failure returns 502 with a fixed message.
### 5.3 Dexie v15 (additive)
- `dish_days: '&date, fetchedAt'` — parsed `DishDay`.
- `dish_plans: '&date'` — "Not there" choices for the date. Plans themselves are derived from inputs each time, so they cannot go stale.
- `swipe_uses: '++id, weekStart, &[date+period]'`. Manual corrections use period `manual-<timestamp>`.
- `MealEntry` gains optional unindexed `dish?: { date, period, itemKey, est? }` and `logId?`.
- Backup: all three tables added to export, clear and restore; `BACKUP_VERSION` stays 1 since `restore` treats absent tables as empty. `dish_passcode` joins `SENSITIVE_SETTING_KEYS`.

## 6. Time
`src/lib/dish/time.ts` derives the New York date, weekday and minutes with `Intl.DateTimeFormat`. `meal_entries.date` keeps its convention (device-local midnight), using the New York calendar date's local midnight.

## 7. Logging
`src/lib/dish/log.ts` writes entries and the swipe in one Dexie transaction. Each log has a `logId`; a repeat with the same id is a no-op. Undo removes that log's rows, and the swipe if no Dish rows remain for that date+meal. `deleteMealEntry` releases the swipe the same way. `macro_gap` fires once per log.

## 8. UI
`DishCard` in `Macros.tsx`, today only, after the totals card. States: needs passcode, loading, closed (with reopening date if known), no menu posted, plan, miss, no swipes, offline with saved menu age, error. `DishSheet` holds plans and menu, following `QuickAddSheet`'s sheet pattern. Tap targets at least 44px.

## 9. Service worker
Skip same-origin `/api/` in `public/sw.js` and bump `CACHE` to v10. This also stops iCal responses being served stale forever.

## 10. Contracts and definitions added after design review
- **Types** live in `src/db/types.ts` (stored) and `src/lib/dish/planner.ts` (`PlanInput`, `DayPlan`). An item's `key` is the SKU of the exact serving size. Proxy output is `RawDishDay` in `src/lib/dish/parse.ts`.
- **Upstream request:** endpoint, queries, headers and campus/location keys are constants in `api/dish.ts`; `mealPeriod` is the numeric id. Only the key value comes from the environment.
- **Periods:** Breakfast to breakfast, Brunch and Lunch to lunch, Dinner to dinner. All Day items join every open meal. Other periods are ignored.
- **Remaining meal:** New York minutes are before its close, so upcoming meals count. **In progress:** today's log has Dish food for that meal and it has not closed.
- **Score (lower is better):** calorie miss as a fraction of target (over counts 1.5x) + 2x protein shortfall fraction + 0.02 per item + 0.015 per third serving. Ties break on item keys.
- **Not there:** stored per date as `period:itemKey` or `period:stationId`; filtered before planning, reversible in the menu.
- **Freshness:** 6 h, or 30 min if an open day has no items, in both KV and the client. Failures pause retries for 5 minutes in both, except being offline, which retries at once.
- **Passcode:** at least 24 characters or the proxy returns 500; both sides hashed before a constant-time compare. A 401 shows "wrong passcode" with re-entry, and it can be changed any time from the sheet.
- **Bad numbers:** only finite values from 0 to 5000 kcal or 500 g are accepted; anything else is "est.".
- **Time zones:** the card shows only when the device date equals the New York date being viewed, so logs never land on a hidden day.
- **Calories default** also changes in `src/lib/health.ts`, which shares the key.
- **Prefetch:** `src/App.tsx` loads the menu on open and on return to the app.

## 11. Open questions
A full real menu has not been seen (hall closed until 2027-01-18). Verify around 2027-01-19.
