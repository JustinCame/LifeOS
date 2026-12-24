// GET /api/dish?date=YYYY-MM-DD
//
// Fetches one day's menu for The Dish so the app can plan around it. The
// dining site only allows its own pages to call its API from a browser.
//
// Auth: shared secret. DISH_PROXY_SECRET must match `Authorization: Bearer`.
// The menu is for personal use only under the site's terms, so this must
// never be readable by anyone without the passcode.
//
// DISH_UPSTREAM_KEY is the key the dining site hands every visitor's browser.
//
// Self-contained on purpose: Vercel functions here do not import from src/.
// The response shape is RawDishDay in src/lib/dish/parse.ts.

import { createHash, timingSafeEqual } from 'node:crypto'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { kv } from '@vercel/kv'

export const config = { runtime: 'nodejs', maxDuration: 60 }

const ENDPOINT =
  'https://api.elevate-dxp.com/api/mesh/c087f756-cc72-4649-a36f-3a41b700c519/graphql'
const LOCATION = { campusUrlKey: 'campus', locationUrlKey: 'the-dish' }
const MEAL_PERIODS = [10, 13, 25, 16, 4] // breakfast, brunch, lunch, dinner, all day
const MIN_SECRET_LENGTH = 24
const CACHE_SEC = 6 * 60 * 60
const EMPTY_CACHE_SEC = 30 * 60
const FAIL_PAUSE_SEC = 5 * 60
const TIMEOUT_MS = 8000

const LOCATION_QUERY = `query getLocation($campusUrlKey: String!, $locationUrlKey: String!) {
  getLocation(campusUrlKey: $campusUrlKey, locationUrlKey: $locationUrlKey) {
    commerceAttributes { children { id name } }
    aemAttributes { hoursOfOperation { schedule } }
  }
}`

const MENU_QUERY = `query getLocationRecipes($campusUrlKey: String!, $locationUrlKey: String!, $date: String!, $mealPeriod: Int, $viewType: Commerce_MenuViewType!) {
  getLocationRecipes(campusUrlKey: $campusUrlKey, locationUrlKey: $locationUrlKey, date: $date, mealPeriod: $mealPeriod, viewType: $viewType) {
    locationRecipesMap { dateSkuMap { date stations { id skus { simple configurable { sku variants } } } } }
    products { items {
      name
      sku
      attributes { name value }
      ... on Catalog_ComplexProductView { options { values { id title } } }
    } }
  }
}`

const KEEP = [
  'calories', 'protein', 'total_carbohydrates', 'total_fat',
  'serving_size', 'serving_fraction', 'serving_unit',
  'is_bulk', 'is_hide_from_web_menu',
]
const SIZES = 'configurable_option_attributes'

type Dict = Record<string, unknown>

interface LocationData {
  getLocation: {
    commerceAttributes: { children: { id: number; name: string }[] }
    aemAttributes: { hoursOfOperation: { schedule: unknown[] } }
  }
}
interface MenuItem {
  name: string
  sku: string
  attributes: { name: string; value: unknown }[]
  options?: { values?: { id: string; title: string }[] | null }[] | null
}
interface MenuData {
  getLocationRecipes: {
    locationRecipesMap: { dateSkuMap: { date: string; stations: unknown[] }[] | null } | null
    products: { items: MenuItem[] | null } | null
  } | null
}

// The KV client puts the whole request body in its error messages, which would
// copy the menu into the logs. Keep only the start.
function logError(what: string, err: unknown): void {
  const detail = err instanceof Error ? `${err.name}: ${err.message.slice(0, 120)}` : 'unknown'
  console.error(`[dish] ${what}: ${detail}`)
}

const digest = (s: string) => createHash('sha256').update(s).digest()

function nyDate(offsetDays: number): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offsetDays)
  return d.toISOString().slice(0, 10)
}

async function query<T>(key: string, text: string, variables: Dict): Promise<T> {
  const params = new URLSearchParams({ query: text, variables: JSON.stringify(variables) })
  const res = await fetch(`${ENDPOINT}?${params}`, {
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-api-key': key,
      store: 'ch_wildcathospitality_en',
      'magento-store-view-code': 'ch_wildcathospitality_en',
      'magento-store-code': 'ch_wildcathospitality',
      'magento-website-code': 'ch_wildcathospitality',
      'aem-elevate-clientpath': 'ch/wildcathospitality/en',
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`upstream ${res.status}`)
  const body = (await res.json()) as { data?: T; errors?: unknown[] }
  if (!body.data || body.errors?.length) throw new Error('upstream query error')
  return body.data
}

const pick = (from: Dict, keys: string[]): Dict =>
  Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]))

// Drops ingredients, images, prices and payment data, which the app does not
// use and which would push a full day past KV's 1 MB value limit.
function trimItem(item: MenuItem) {
  const all = Object.fromEntries(item.attributes.map((a) => [a.name, a.value]))
  const attributes = pick(all, KEEP)
  if (typeof all[SIZES] === 'string') {
    try {
      const sizes = JSON.parse(all[SIZES]) as Record<string, Dict>
      attributes[SIZES] = JSON.stringify(
        Object.fromEntries(Object.entries(sizes).map(([id, v]) => [id, pick(v, ['sku', ...KEEP])])),
      )
    } catch {
      attributes[SIZES] = '' // unreadable: the item shows without nutrition
    }
  }
  return {
    name: item.name,
    sku: item.sku,
    attributes,
    sizes: (item.options ?? []).flatMap((o) => o.values ?? []).map(({ id, title }) => ({ id, title })),
  }
}

async function fetchDay(key: string, date: string) {
  const { getLocation } = await query<LocationData>(key, LOCATION_QUERY, LOCATION)
  const menus = []
  // One at a time: this is someone else's server.
  for (const mealPeriod of MEAL_PERIODS) {
    const { getLocationRecipes: menu } = await query<MenuData>(key, MENU_QUERY, {
      ...LOCATION, date, mealPeriod, viewType: 'DAILY',
    })
    const stations = (menu?.locationRecipesMap?.dateSkuMap ?? [])
      .filter((d) => d.date === date)
      .flatMap((d) => d.stations)
    const items = (menu?.products?.items ?? []).map(trimItem)
    // Food that belongs to no station means the site changed its format. Say
    // so rather than showing an empty menu.
    if (items.length > 0 && stations.length === 0) throw new Error('items without stations')
    menus.push({ periodId: mealPeriod, stations, items })
  }
  return {
    date,
    fetchedAt: Date.now(),
    stations: getLocation.commerceAttributes.children.map(({ id, name }) => ({ id, name })),
    schedules: getLocation.aemAttributes.hoursOfOperation.schedule,
    menus,
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader('cache-control', 'private, no-store')
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'method_not_allowed' })
    return
  }

  const secret = process.env.DISH_PROXY_SECRET
  const key = process.env.DISH_UPSTREAM_KEY
  if (!secret || secret.length < MIN_SECRET_LENGTH || !key) {
    res.status(500).json({ error: 'server_secret_not_configured' })
    return
  }
  // Hashing first gives equal lengths, which timingSafeEqual requires.
  if (!timingSafeEqual(digest(req.headers.authorization ?? ''), digest(`Bearer ${secret}`))) {
    res.status(401).json({ error: 'unauthorized' })
    return
  }

  const date = req.query.date
  if (typeof date !== 'string' || ![nyDate(-1), nyDate(0), nyDate(1)].includes(date)) {
    res.status(400).json({ error: 'bad_date' })
    return
  }

  const cacheKey = `dish:v1:${date}`
  const failKey = `dish:fail:${date}`
  try {
    const cached = await kv.get(cacheKey)
    if (cached) {
      res.status(200).json(cached)
      return
    }
    if (await kv.get(failKey)) {
      res.status(502).json({ error: 'upstream_failed' })
      return
    }
    // Start the pause before fetching. A cached menu is found first, so this
    // only matters when the fetch or the cache write below fails.
    await kv.set(failKey, 1, { ex: FAIL_PAUSE_SEC })
  } catch (err) {
    // Without the cache there is no limit on upstream calls, so stop here.
    logError('cache unavailable', err)
    res.status(503).json({ error: 'cache_unavailable' })
    return
  }

  let day: Awaited<ReturnType<typeof fetchDay>>
  try {
    day = await fetchDay(key, date)
  } catch (err) {
    logError('fetch failed', err)
    res.status(502).json({ error: 'upstream_failed' })
    return
  }
  try {
    const empty = day.menus.every((m) => m.items.length === 0)
    await kv.set(cacheKey, day, { ex: empty ? EMPTY_CACHE_SEC : CACHE_SEC })
  } catch (err) {
    logError('cache write failed', err)
  }
  res.status(200).json(day)
}
