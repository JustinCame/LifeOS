> Traced from source, not from the README. Every edge below cites the file and line where the behaviour is defined. If the diagram and the code disagree, the code is authoritative — please file a diff against this doc rather than the other way around.

## How data flows

The app is a **local-first PWA** — every user-facing screen reads from and writes to Dexie/IndexedDB on the device. Nothing is required to be online for the seven tabs (Today, Calendar, Fitness, Macros, Health, Habits, Notes) to render the user's existing data.

Three things do reach off-device:

1. **The Anthropic API** — hit directly from the browser using `dangerouslyAllowBrowser: true`. The key is read at call time from `settings["anthropic_api_key"]` in Dexie (`src/lib/anthropic.ts:10-14`), falling back to the `VITE_ANTHROPIC_API_KEY` env var. Both butler chat (`streamChat`, `src/lib/anthropic.ts:125`) and the passive-insight layer (`generateInsight`, `src/lib/insights/generate.ts:115`) share this contract.
2. **Google APIs** — the OAuth path for calendar sync fires from the browser via `authedFetch` (`src/lib/google.ts:82`), reading events from `calendar/v3/calendars/primary/events` (`src/lib/calendar.ts:75`). Alfred's calendar tools (`src/lib/calendarTools.ts`) also hit Google directly, not through the Vercel functions.
3. **Vercel serverless functions** — five routes under `/api`, each doing something small: iCal proxy (`api/ical.ts`), push subscription store (`api/subscribe.ts`), morning-brief queue (`api/queue-push.ts`), push delivery (`api/push.ts`), and the dining hall menu proxy (`api/dish.ts`). Vercel KV is shared state between the queue and the cron, and caches the menu. The Anthropic key never touches these routes.

The passive-insight layer is fundamentally **deterministic TypeScript deciding when the model may speak, and structured outputs constraining what it says**. Triggers (`src/lib/insights/triggers.ts:868-955`) run on `on_write` (after a mutation helper) or `scheduled` (every ~30 min from `useInsightScheduler` in `src/App.tsx:191`), each with its own coach, surface, and severity. Model calls are guarded by (a) a SHA-256 hash of the exact input slice so we never re-ask about identical data (`engine.ts:137-148`), (b) a per-day cap of 12 (`engine.ts:41-42`), and (c) a per-`kind+subjectKey` cooldown after a dismissal (`engine.ts:150-165`).

Butlers are **scope-enforced by tool visibility, not by prompt discipline**. `toolsForCoach(coachKey)` (`src/screens/Chat.tsx:21-28`) returns exactly one static list of tools per coach. The model literally cannot request a tool it wasn't handed — the API rejects it as an unknown tool name; the local map lookup (`src/lib/anthropic.ts:214`) is only a defence-in-depth fallback.

Two tables are declared in the Dexie schema but never read or written by any current screen: **`meals`** (superseded by `meal_entries` in v2) and **`transactions`** (never wired up). They still occupy schema slots; see "Contradictions & dead code" below.

---

## Diagram 1 — system architecture

```mermaid
graph TD
  classDef browser fill:#1e293b,stroke:#64748b,color:#e2e8f0
  classDef server fill:#7c2d12,stroke:#f97316,color:#fed7aa
  classDef store fill:#14532d,stroke:#22c55e,color:#bbf7d0
  classDef external fill:#4c1d95,stroke:#a855f7,color:#e9d5ff

  subgraph client["iPhone browser (React 19, Vite 8, Tailwind v4)"]
    App["App.tsx — 7 tabs, ChatDock, MetricSheet, BackupSheet"]

    subgraph tabs["Screens"]
      Today["Today"]
      Cal["Calendar"]
      Fit["Fitness"]
      Mac["Macros"]
      Hea["Health"]
      Hab["Habits"]
      Not["Notes"]
    end

    ChatUI["Chat.tsx — butler chat sheet"]

    subgraph butlers["Butlers (Chat.tsx:21-28 tools; coaches.ts prompts)"]
      Alfred["Alfred (home) — Haiku 4.5"]
      Jarvis["Jarvis (fitness) — Sonnet 4.6"]
      Sebastian["Sebastian (macros) — Sonnet 4.6"]
      Cornelius["Cornelius (health) — Sonnet 4.6"]
      Benson["Benson (goals) — Haiku 4.5"]
    end

    subgraph passive["Passive insight layer (src/lib/insights)"]
      Sched["useInsightScheduler — mount + visibilitychange (App.tsx:191)"]
      Engine["engine.runTriggers — 30 min TTL, SHA-256 dedupe, cap 12"]
      Trigs["triggers.ts — 8 triggers, on_write and scheduled"]
      Gen["generate.ts — Anthropic call, JSON schema, NONE handling"]
      PQ["pushQueue.ts — POST /api/queue-push if pushSlot set"]
    end

    subgraph tools["Tool modules (only visible to matching butler)"]
      CT["calendarTools.ts — create/update/delete/list events (Alfred)"]
      FT["fitnessTools.ts — start/add_exercise/log_set/finish (Jarvis)"]
      MT["macroTools.ts — log_food_from_library, log_new_food (Sebastian)"]
    end

    subgraph dexie["Dexie IndexedDB — schema v15, 24 tables (src/db/index.ts:478-482)"]
      dxSet["settings — anthropic_api_key, queue_push_secret, google_auth, ical_urls, goals..."]
      dxTask["tasks"]
      dxWk["workouts"]
      dxMeals["meals (LEGACY, unused)"]
      dxTx["transactions (declared, never used)"]
      dxHab["habits"]
      dxHabE["habit_entries"]
      dxGoal["goals"]
      dxHealth["health_logs"]
      dxChat["chat_history — per-conversationId, 60-turn window"]
      dxBrief["cached_briefs — weekly review cache"]
      dxFood["foods"]
      dxMe["meal_entries"]
      dxGJ["goal_journal"]
      dxEx["exercises"]
      dxWT["workout_templates"]
      dxCard["cardio_sessions"]
      dxNote["notes — pinnedAt, archivedAt, *tags (v14)"]
      dxRec["recipes"]
      dxDL["daily_logs — one row per calendar day"]
      dxIn["insights — kind, coach, status, subjectKey, inputHash"]
    end

    subgraph swpane["Service Worker — public/sw.js v9"]
      SWshell["Shell cache — v9 network-first navigate, cache-first assets (sw.js:69)"]
      SWtimer["Scheduled timers — Map<id, setTimeout> for fitness notifications (sw.js:17-54)"]
      SWpush["push event handler — showNotification with url payload (sw.js:99)"]
    end

    KeyRead["getApiKey — settings first, VITE_ANTHROPIC_API_KEY fallback (anthropic.ts:10-14; generate.ts:185-190)"]
  end

  subgraph vercel["Vercel deployment"]
    Static["Static hosting — dist bundle 977 KB, sw.js, favicon"]

    subgraph api["Serverless functions under /api"]
      IcalFn["/api/ical — GET, URL allowlist, 5 min edge cache (ical.ts)"]
      SubFn["/api/subscribe — POST, NO auth, sets push subscription in KV (subscribe.ts)"]
      QueueFn["/api/queue-push — POST, Bearer QUEUE_PUSH_SECRET, morning slot only (queue-push.ts)"]
      DishFn["/api/dish — GET, Bearer DISH_PROXY_SECRET, one hall, 6 h KV cache (dish.ts)"]
      PushFn["/api/push — GET, Bearer CRON_SECRET when set, sends via web-push (push.ts)"]
    end

    KV["Vercel KV — push:subscription, push:pending:morning (24h TTL), dish:v1:DATE (6h TTL)"]

    Cron["Vercel Cron scheduler — 4 entries in vercel.json"]
  end

  subgraph ext["External services"]
    Anthropic["Anthropic API — api.anthropic.com/v1/messages"]
    GoogAPI["Google APIs — calendar.googleapis.com, oauth2.googleapis.com"]
    GoogICS["Google Calendar iCal feeds — calendar.google.com/calendar/ical/..."]
    WebPushSvc["Browser push endpoints — via web-push VAPID"]
  end

  App --> tabs
  App --> ChatUI
  App --> Sched
  Sched -->|"scheduled cadence"| Engine
  Engine --> Trigs
  Engine -->|"per candidate"| Gen
  Engine -->|"if trigger.pushSlot"| PQ
  Engine -->|"add / update"| dxIn

  ChatUI -->|"user text, per coach"| butlers
  ChatUI -->|"append user + assistant"| dxChat
  ChatUI -->|"per coach, static list"| tools

  Alfred -->|"buildHomePrompt reads"| dxTask
  Alfred --> dxHab
  Alfred --> dxHabE
  Alfred --> dxHealth
  Alfred --> dxMe
  Alfred --> dxWk
  Alfred --> dxGoal
  Alfred --> CT

  Jarvis -->|"buildFitnessPrompt reads"| dxWk
  Jarvis --> dxEx
  Jarvis --> FT

  Sebastian -->|"buildMacrosPrompt reads"| dxMe
  Sebastian --> dxFood
  Sebastian --> MT

  Cornelius -->|"buildHealthPrompt reads"| dxHealth

  Benson -->|"buildGoalsPrompt reads"| dxGoal
  Benson --> dxGJ

  FT -->|"db.workouts.update, db.exercises.update"| dxWk
  FT --> dxEx
  MT -->|"db.meal_entries.add, db.foods.add/update"| dxMe
  MT --> dxFood

  Trigs -->|"reads"| dxMe
  Trigs --> dxFood
  Trigs --> dxWk
  Trigs --> dxHealth
  Trigs --> dxIn

  Gen -->|"reads key"| KeyRead
  ChatUI -->|"reads key"| KeyRead
  KeyRead --> dxSet

  Gen -->|"POST /v1/messages, output_config.format"| Anthropic
  ChatUI -->|"streamChat, tool loop up to 6 iters"| Anthropic

  CT -->|"authedFetch with OAuth bearer"| GoogAPI
  Cal -->|"listEventsForRange, OAuth branch"| GoogAPI
  Cal -->|"listEventsForRange, iCal branch"| IcalFn
  Today -->|"listEventsForRange in coaches.ts"| GoogAPI
  Today --> IcalFn

  IcalFn -->|"server-side fetch, 5 min cache"| GoogICS
  MacrosDish["Macros — DishCard, via src/lib/dish/client.ts"] --> DishFn
  DishFn --> KV
  DishFn -->|"6 queries, one at a time"| DiningSite["Dining site GraphQL API"]

  Not -->|"reads / writes"| dxNote

  Today -->|"writes journal"| dxDL

  Fit -->|"linked habit sync + workouts"| dxWk
  Fit --> dxHabE
  Fit --> dxCard

  Hea -->|"MetricSheet writes"| dxHealth

  PQ -->|"Authorization Bearer queue_push_secret"| QueueFn
  QueueFn -->|"kv.set push:pending:morning, ex 86400"| KV
  Cron -->|"0 13 * * * insight / 30 13 tracking / 30 1 habits / 0 1 * * 1 backup"| PushFn
  PushFn -->|"kv.get push:pending:<slot>, kv.del on consume"| KV
  PushFn -->|"kv.get push:subscription"| KV
  PushFn -->|"webpush.sendNotification, unsubscribes on 404/410"| WebPushSvc
  WebPushSvc -->|"push event, showNotification"| SWpush

  App -->|"registers SW"| SWshell
  Fit -->|"postMessage schedule-notification / cancel-notification"| SWtimer

  Static -.->|"served by"| App
  SubFn -->|"kv.set push:subscription"| KV
```

**Node-and-edge citations for Diagram 1** — one line per non-trivial edge, sorted by source pane.

| Edge | Source |
|------|--------|
| `App` renders one of 7 tabs and mounts `ChatDock` | `src/App.tsx:80-131` |
| `useInsightScheduler` fires `runTriggers("scheduled")` on mount + `visibilitychange` | `src/App.tsx:191-205` |
| `runTriggers` gates on 30-min TTL and calls `TRIGGERS[].check` | `src/lib/insights/engine.ts:52-93` |
| Per-candidate: `hashSlice` (SHA-256), `insights_none_hashes`, TTL cooldown, daily cap 12 | `src/lib/insights/engine.ts:131-215` |
| Insert row → `db.insights.add`; if `trigger.pushSlot`, `void queuePush({...})` | `src/lib/insights/engine.ts:234-247` |
| 8 registered triggers (`macro_gap`, `food_sanity`, `workout_verdict`, `lift_stalled`, `fatigue_interpret`, `sleep_before_heavy`, `tdee_drift`, `morning_brief`) | `src/lib/insights/triggers.ts:868-955` |
| Only `morning_brief` declares `pushSlot: 'morning'` | `src/lib/insights/triggers.ts:955` |
| `generateInsight` calls Anthropic with `output_config.format` (json_schema) | `src/lib/insights/generate.ts:129-142` |
| `getApiKey`: prefers `settings["anthropic_api_key"]`, falls back to env | `src/lib/anthropic.ts:10-14`; duplicated at `src/lib/insights/generate.ts:185-190` |
| Chat reads per-`conversationId` history, slices last 60, calls `buildCoachPrompt` | `src/screens/Chat.tsx:41-49`, `115-138` |
| `toolsForCoach(coachKey)` — the only place tool scope is bound | `src/screens/Chat.tsx:21-28` |
| `streamChat` builds `toolsByName` map, loops up to `MAX_ITERATIONS = 6`, echoes tool_use back as assistant, tool_result as user | `src/lib/anthropic.ts:141-249` |
| Unknown tool name → `is_error: true` — defense-in-depth after tool-visibility scoping | `src/lib/anthropic.ts:214-224` |
| Butler system prompts (data reads for each) | `src/lib/coaches.ts:141-273` (Alfred), `275-369` (Jarvis), `371-478` (Sebastian), `480-551` (Benson), `553-631` (Cornelius) |
| Fitness tools mutate `db.workouts` and `db.exercises` | `src/lib/fitnessTools.ts:119`, plus `db.exercises` updates in `add_exercise_to_workout` |
| Macro tools mutate `db.meal_entries` and `db.foods` | `src/lib/macroTools.ts:40, 49, 103, 112` |
| Calendar tools hit Google directly via `authedFetch` | `src/lib/calendarTools.ts` + `src/lib/google.ts:82` |
| `listEventsForRange` — iCal path first if configured, OAuth fallback | `src/lib/calendar.ts:48-102` |
| Dexie schema at v15 (24 tables; v15 adds `dish_days`, `dish_plans`, `swipe_uses`) | `src/db/index.ts:478-482` |
| `sw.js` v9 shell cache — network-first navigate, cache-first assets | `public/sw.js:69-94` |
| `sw.js` scheduled timers — `Map<id, setTimeout>` for fitness rest/HIIT/cardio notifications | `public/sw.js:17-54` |
| `sw.js` push event handler — showNotification with url payload | `public/sw.js:99-119` |
| `/api/ical` — GET only, URL allowlist regex, 5 min edge cache | `api/ical.ts:22-77` |
| `/api/dish` — GET, requires `Bearer DISH_PROXY_SECRET`, date within a day of New York today, KV cache with a 5 min pause after failures | `api/dish.ts` |
| `/api/subscribe` — POST, **no auth**, sets/clears `push:subscription` in KV | `api/subscribe.ts:41-53` |
| `/api/queue-push` — POST, requires `Bearer QUEUE_PUSH_SECRET`, `ALLOWED_SLOTS = {morning}` | `api/queue-push.ts:36-89` |
| `/api/push` — GET, requires `Bearer CRON_SECRET` only when the env var is set (bug-adjacent) | `api/push.ts:54-61` |
| `/api/push` insight branch — reads `push:pending:<slot>` and `kv.del` on consume | `api/push.ts:72-89` |
| `/api/push` sends via `webpush.sendNotification`; unsubscribes on 404 / 410 | `api/push.ts:111-127` |
| Cron schedule (4 entries): insight 13:00 UTC, tracking 13:30, habits 01:30, backup Mon 01:00 | `vercel.json:2-19` |

---

## Diagram 2 — butler request flow

Traced with the fitness butler for a message like "log 8 at 135 on bench". Alfred (calendar tools) and Sebastian (macro tools) follow the same shape; the substitutions are the tool list, prompt builder, and Dexie tables mutated.

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant ChatUI as "Chat.tsx"
  participant DB as "Dexie (chat_history + settings + domain tables)"
  participant Prompt as "buildCoachPrompt (coaches.ts)"
  participant Stream as "streamChat (anthropic.ts)"
  participant API as "Anthropic API (api.anthropic.com)"
  participant Tool as "FITNESS_TOOLS handler (fitnessTools.ts)"

  User->>ChatUI: types text, presses submit -- Chat.tsx:100
  ChatUI->>DB: db.chat_history.add role=user -- Chat.tsx:108-113
  ChatUI->>DB: read chat_history where conversationId, sortBy createdAt -- Chat.tsx:115-118
  DB-->>ChatUI: full history rows
  ChatUI->>ChatUI: slice last 60 turns, drop leading assistant -- Chat.tsx:120-134
  ChatUI->>Prompt: buildCoachPrompt(coachKey) -- Chat.tsx:138
  Prompt->>DB: reads workouts and exercises -- coaches.ts:278-321
  DB-->>Prompt: workouts, exercises
  Prompt-->>ChatUI: BASE_PROMPT + Jarvis role + tool docs + data blocks

  Note over ChatUI: Scope binding — Chat.tsx:21-28 returns FITNESS_TOOLS for coachKey=fitness. Other tool lists are never handed to this call.

  ChatUI->>Stream: streamChat(messages, systemPrompt, callbacks, FITNESS_TOOLS, coach opts) -- Chat.tsx:146-173
  Stream->>DB: getApiKey -- settings.get anthropic_api_key -- anthropic.ts:10-14
  DB-->>Stream: sk-ant key -- or VITE_ANTHROPIC_API_KEY fallback
  Stream->>Stream: build toolsByName Map -- anthropic.ts:142

  loop iter less than MAX_ITERATIONS 6 -- anthropic.ts:161-164
    Stream->>API: messages.stream model=sonnet-4-6, tools=apiTools, thinking=adaptive -- anthropic.ts:165-174
    API-->>Stream: text deltas -- anthropic.ts:176-179 -- then finalMessage 181
    Stream->>ChatUI: onTextDelta streams into streaming state -- Chat.tsx:150-154

    alt finalMessage.stop_reason == tool_use AND content has tool_use blocks
      Stream->>Stream: collect tool_use blocks -- anthropic.ts:190-198 -- push assistant turn 201
      loop for each tool_use
        Stream->>Stream: toolsByName.get(name) -- anthropic.ts:214
        alt unknown tool name -- defense-in-depth
          Stream->>Stream: tool_result is_error true, Unknown tool X -- anthropic.ts:215-224
        else known
          Stream->>Tool: tool.handler(input) -- anthropic.ts:227
          Tool->>DB: db.workouts.update or db.meal_entries.add etc
          DB-->>Tool: ok
          Tool-->>Stream: user-readable text -- isError is true when text begins with Error
        end
        Stream->>ChatUI: onToolResult name, text, isError -- anthropic.ts:235
      end
      Stream->>Stream: push toolResults as user turn -- anthropic.ts:247 -- loop continues
    else stop_reason not tool_use OR no tool_use blocks
      Stream->>ChatUI: onComplete totalText -- anthropic.ts:207
      ChatUI->>DB: db.chat_history.add role=assistant final text -- Chat.tsx:156-161
    end
  end

  Note over Stream,DB: On Anthropic 401 the key is deleted from settings so the paste form re-renders -- anthropic.ts:253-257
```

**Scope-enforcement mechanism.** Both layers exist; the primary one is the first:

1. **Tool visibility** (`src/screens/Chat.tsx:21-28`). `toolsForCoach(coachKey)` returns exactly one static list — `MACRO_TOOLS` for macros, `FITNESS_TOOLS` for fitness, `CALENDAR_TOOLS` for home, `[]` for goals and health. The API only ever sees the coach's own tools; the model literally cannot generate a `tool_use` for a name it wasn't told about.
2. **Local map guard** (`src/lib/anthropic.ts:214`). If the model somehow emits an unknown tool name, `toolsByName.get(name)` misses and the loop returns `is_error: true` instead of running anything. This is redundant given (1) — kept as defence-in-depth.

There is no per-tool argument validation beyond the JSON schema the SDK sends to Anthropic. Tools trust the model's typed inputs; that's the design.

---

## Contradictions & dead code found while tracing

Only listing things where the source clearly disagrees with what the README or comments say, or where declared code has no runtime users.

1. **README says "6 conversational butlers" was the older count, now claims "five conversational butlers"**. Both counts miss a nuance: `Chat.tsx` routes the **habits** tab to `Benson` (the goals coach) via `tabToCoachKey` (`src/App.tsx:24-35`) — the habits tab has no butler of its own. That's five distinct butlers as the README says, but the reason isn't "one per data-owning section" — it's that Benson does double duty.
2. **README says Alfred / Jarvis / Sebastian are the only tool-using butlers.** This matches `Chat.tsx:21-28`. Confirmed correct.
3. **README says the tool-use loop "runs up to 6 iterations per turn"**. Confirmed at `src/lib/anthropic.ts:161` (`MAX_ITERATIONS = 6`).
4. **README says the schema is v15 with 24 tables**. Confirmed at `src/db/index.ts:478-482`. But two of those tables are dead:
   - **`meals`** — introduced in v1 (`src/db/index.ts:56`), superseded by `meal_entries` in v2 (`:81`). No screen reads or writes it. It still occupies a schema slot on every version bump.
   - **`transactions`** — declared in v1 (`src/db/index.ts:57`) with a full index set, never read or written by any screen or butler prompt I could find. Legacy.
5. **README says `/api/push` "Bearer secret" auth**. Actual behaviour is *conditional*: `if (cronSecret) { ... check bearer ... }` (`api/push.ts:54-61`). If `CRON_SECRET` is ever unset on the Vercel project, `/api/push` becomes publicly callable — anyone can drain the queued morning brief or trigger a push to your device. This is not a "big" bug for a personal app, but the README's implicit "auth is enforced" claim understates the fail-open path.
6. **README implies `/api/subscribe` has some access control**. It doesn't — `api/subscribe.ts:17-53` has no auth at all. Anyone who finds the URL can `POST { subscription }` and overwrite the stored push subscription, redirecting your notifications to their device (or wiping them by POSTing `{ action: 'unsubscribe' }`). Not exploited yet; not defended either.
7. **README says the passive layer's actions render buttons**. `src/lib/insights/generate.ts:207-209` explicitly forces `actions: []` on every insight, and `PASSIVE_MODE_BLOCK` (`:37-54`) tells the model to always output an empty array. Action buttons are not wired — no `InsightCard` action UI exists. If the README says otherwise, the code disagrees.
8. **README lists 8 triggers**. Trigger IDs found in `src/lib/insights/triggers.ts:868-955` are: `macro_gap`, `food_sanity`, `workout_verdict`, `lift_stalled`, `fatigue_interpret`, `sleep_before_heavy`, `tdee_drift`, `morning_brief`. Confirmed — 8 exactly, as the README claims.
9. **Duplicated `getApiKey`.** `src/lib/anthropic.ts:10-14` and `src/lib/insights/generate.ts:185-190` implement the same read (Dexie → env fallback) independently. Not incorrect, but the comment in `generate.ts` notes the duplication is deliberate to avoid a cycle; worth knowing when rotating the setting key.
10. **README says v13 introduced `insights` and v14 introduced notes indexes**. Confirmed at `src/db/index.ts:411-467`. Comment claims `[status+date]` powers the "Home render" query — the actual Home query at `src/screens/Home.tsx:151-172` filters on `status.anyOf(["new","seen"])` and then `.filter(i => i.surface === "home_top")`, so the compound `[status+date]` isn't currently exploited — the query drops the `date` filter. Not a bug, but the index isn't earning its keep.

---

## Verification note

Both diagrams were parsed with `@mermaid-js/mermaid-cli` v11 (`mmdc`) locally against the Mermaid 11 grammar and rendered to SVG without errors. Rule of thumb used: flowchart node labels wrap parens / slashes / colons in `"..."`, subgraphs get an explicit id plus quoted title, arrow labels use the `-->|"text"|` form; sequenceDiagram messages are unquoted free text (mermaid reads them to end-of-line, so quoting them would be printed literally and can trip the tokenizer). If either diagram fails to render after future edits, run `npx @mermaid-js/mermaid-cli -i <block>.mmd -o out.svg` locally to reproduce the exact parser message.
