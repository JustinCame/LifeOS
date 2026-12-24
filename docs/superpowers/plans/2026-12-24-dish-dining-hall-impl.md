# The Dish in Macros: implementation plan

**Base branch:** main
**Spec:** `docs/superpowers/specs/2026-12-24-dish-dining-hall-design.md`
**Boundaries:** no deploy, no merge. The repo is public: no real menu data, passcode or site key in any file. Tests use invented foods.
**Baseline before work:** `npx tsc -b` has 40 errors and `npm run lint` 47 errors, all pre-existing. New and changed code must add none.

Each task: write failing tests, implement, run `npm test`, commit.

- [x] **1. Test setup.** Add dev deps `vitest`, `fake-indexeddb`; script `"test": "vitest run"`. Done: `npm test` runs.
- [x] **2. Service worker.** `public/sw.js`: return early for same-origin `/api/`; bump `CACHE`. Test loads the file in a `vm` context and checks `/api/x` is not intercepted while `/a.js` is.
- [x] **3. Database and backup.** `src/db/types.ts` (`DishDay`, `DishMeal`, `DishItem`, `DishChoices`, `SwipeUse`, `MealEntry.dish`), `src/db/index.ts` v15, `src/lib/backup.ts`. Tests: a v14 database with rows opens at v15 intact; export/import round-trips new tables; an old backup without them restores; passcode is not exported and survives restore.
- [x] **4. Time and hours.** `src/lib/dish/time.ts`: `nyNow`, `nyDateToLocalStart`, `nyWeekStart`. `src/lib/dish/hours.ts`: `parseOpeningHours`, `hoursFor`. Tests: DST days, UTC and Tokyo devices, special schedules, closed days.
- [x] **5. Parser.** `src/lib/dish/parse.ts`: `parseDishDay(raw)` returns `DishDay`, throws `DishFormatError` on an unknown shape. Tests: simple and configurable items, several sizes, missing macro is null, bulk/hidden skipped, bad JSON in one item skips only that item.
- [x] **6. Proxy.** `api/dish.ts`. Tests mock `fetch` and `@vercel/kv`: missing env, wrong passcode, bad/out-of-range date, cache hit makes no upstream call, upstream failure, trimmed output.
- [x] **7. Client.** `src/lib/dish/client.ts`: `loadDishDay(date)` returns saved data under 6 h old, else fetches, else falls back to today's saved copy marked stale. Never returns another date's menu. Passcode setting key `dish_passcode`.
- [x] **8. Planner.** `src/lib/dish/planner.ts`: pure `planDay(input)`, deterministic beam search. Tests: every rule in spec section 4, including impossible days and speed (150 items a meal; about 65 ms on a Mac, test limit 500 ms so slow machines don't fail it).
- [x] **9. Logging and swipes.** `src/lib/dish/log.ts`, `src/lib/dish/swipes.ts`; `deleteMealEntry` and default goals in `src/lib/macros.ts`. Tests: one transaction, same `logId` twice, undo, swipe release, manual correction.
- [x] **10. UI.** `src/components/DishCard.tsx`, `src/components/DishSheet.tsx`, wired into `src/screens/Macros.tsx`. Prefetch from `src/App.tsx`. Done when each works in the browser: passcode entry, wrong passcode, change passcode; goal switch and dismiss; typed numbers for an "est." item; Not there and undo; undo a log; swipe correction; menu by meal and station.
- [x] **11. Docs.** `README.md`, `docs/architecture.md` (including its list and diagram of `/api` routes), including the two env vars.
- [x] **12. Verify.** `npm test`, `npm run build`, tsc and lint compared with baseline, a separate `tsc --noEmit` for `api/dish.ts`, then the browser flow at 390x844 and 1440x900 with a mocked proxy, including offline, closed and miss states.
- [ ] **13. PR.** Push, open PR with mock-data screenshots, run the three code reviewers.

**Not in this plan:** exchanges, school dollars, notifications, AI, deployment.
