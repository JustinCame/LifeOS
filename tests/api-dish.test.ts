import type { VercelRequest, VercelResponse } from '@vercel/node'
import { beforeEach, expect, it, vi } from 'vitest'
import handler from '../api/dish'
import { parseDishDay } from '../src/lib/dish/parse'

const store = vi.hoisted(() => new Map<string, { value: unknown; ex: number }>())
const kvGet = vi.hoisted(() => vi.fn())
const kvSet = vi.hoisted(() => vi.fn())
vi.mock('@vercel/kv', () => ({
  kv: {
    get: kvGet,
    set: kvSet,
  },
}))

const SECRET = 'test-secret-that-is-long-enough'
const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

const attr = (o: Record<string, unknown>) => Object.entries(o).map(([name, value]) => ({ name, value }))
const upstream = (withItems = true) => async (url: string) => {
  const q = new URL(url).searchParams
  if (q.get('query')!.includes('getLocation(')) {
    return Response.json({ data: { getLocation: {
      commerceAttributes: { children: [{ id: 1, name: 'Mock Grill', image: 'x' }] },
      aemAttributes: { hoursOfOperation: { schedule: [{ name: 'Standard', type: 'standard', meal_periods: [{ meal_period: 'Lunch', opening_hours: 'Mo-Su 11:00-14:00' }] }] } },
    } } })
  }
  const lunch = JSON.parse(q.get('variables')!).mealPeriod === 25
  if (!lunch || !withItems) return Response.json({ data: { getLocationRecipes: { locationRecipesMap: null, products: null } } })
  return Response.json({ data: { getLocationRecipes: {
    locationRecipesMap: { dateSkuMap: [{ date: '2027-01-20', stations: [{ id: 1, skus: { simple: [], configurable: [{ sku: 'p', variants: ['p-1'] }] } }] }] },
    products: { items: [{
      name: 'Mock Item', sku: 'p',
      attributes: attr({ payment_methods: 'SECRETPAY', is_bulk: 'no', configurable_option_attributes: JSON.stringify({ o1: { sku: 'p-1', calories: '100', protein: '9', total_carbohydrates: '3', total_fat: '5', recipe_ingredients: 'LONGTEXT' } }) }),
      options: [{ values: [{ id: 'o1', title: '1 each' }] }],
    }] },
  } } })
}

async function call(over: { auth?: string; date?: unknown; method?: string } = {}) {
  const out = { status: 0, body: undefined as unknown, headers: {} as Record<string, string> }
  const res = {
    setHeader: (k: string, v: string) => void (out.headers[k] = v),
    status(s: number) { out.status = s; return this },
    json(b: unknown) { out.body = b },
  }
  const req = {
    method: over.method ?? 'GET',
    headers: { authorization: over.auth ?? `Bearer ${SECRET}` },
    query: { date: 'date' in over ? over.date : '2027-01-20' },
  }
  await handler(req as unknown as VercelRequest, res as unknown as VercelResponse)
  return out
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-21T02:00:00Z'), toFake: ['Date'] }) // still Jan 20 in New York
  vi.spyOn(console, 'error').mockImplementation(() => {})
  store.clear()
  kvGet.mockReset().mockImplementation(async (k: string) => store.get(k)?.value ?? null)
  kvSet.mockReset().mockImplementation(async (k: string, value: unknown, o: { ex: number }) => void store.set(k, { value, ex: o.ex }))
  fetchMock.mockReset().mockImplementation(upstream())
  process.env.DISH_PROXY_SECRET = SECRET
  process.env.DISH_UPSTREAM_KEY = 'k'
})

it('refuses bad callers before touching the dining site', async () => {
  expect((await call({ method: 'POST' })).status).toBe(405)
  for (const auth of ['', 'Bearer ', 'Bearer nope', SECRET]) expect((await call({ auth })).status).toBe(401)
  for (const date of [undefined, 'x', '2027-01-10', ['2027-01-20', 'x'], '2027-01-20&x=1'])
    expect((await call({ date })).status).toBe(400)
  process.env.DISH_PROXY_SECRET = 'short'
  expect((await call({ auth: 'Bearer short' })).status).toBe(500)
  delete process.env.DISH_PROXY_SECRET
  expect((await call({ auth: 'Bearer undefined' })).status).toBe(500)
  expect(fetchMock).not.toHaveBeenCalled()
})

it('returns a trimmed day the app can parse, then serves it from cache', async () => {
  const first = await call()
  expect(first.status).toBe(200)
  expect(first.headers['cache-control']).toBe('private, no-store')
  const text = JSON.stringify(first.body)
  for (const junk of ['LONGTEXT', 'SECRETPAY', 'image']) expect(text).not.toContain(junk)
  expect(parseDishDay(first.body).meals[0].items[0]).toMatchObject({
    key: 'p-1', servingSize: '1 each', macros: { calories: 100, protein: 9, carbs: 3, fat: 5 },
  })
  expect(fetchMock).toHaveBeenCalledTimes(6)
  await call()
  expect(fetchMock).toHaveBeenCalledTimes(6)
  expect(store.get('dish:v1:2027-01-20')!.ex).toBe(21600)
})

it('rechecks sooner when no menu is posted', async () => {
  fetchMock.mockImplementation(upstream(false))
  expect((await call()).status).toBe(200)
  expect(store.get('dish:v1:2027-01-20')!.ex).toBe(1800)
})

it('pauses after a failure and hides the details', async () => {
  fetchMock.mockImplementation(async () => new Response('internal detail', { status: 500 }))
  const out = await call()
  expect([out.status, out.body]).toEqual([502, { error: 'upstream_failed' }])
  await call()
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('still returns the menu when it cannot be cached, without logging it or refetching', async () => {
  const save = kvSet.getMockImplementation()!
  kvSet.mockImplementation(async (k: string, v: unknown, o: { ex: number }) => {
    if (k.startsWith('dish:v1')) throw new Error(`too big, command was: ${' '.repeat(200)}${JSON.stringify(v)}`)
    return save(k, v, o)
  })
  expect((await call()).status).toBe(200)
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('Mock Item')
  expect((await call()).status).toBe(502)
  expect(fetchMock).toHaveBeenCalledTimes(6)
})

it('reports food with no station as a failure, not an empty menu', async () => {
  fetchMock.mockImplementation(async (url: string) => {
    const body = await (await upstream()(url)).json()
    if (body.data.getLocationRecipes) delete body.data.getLocationRecipes.locationRecipesMap
    return Response.json(body)
  })
  expect((await call()).status).toBe(502)
})

it('does not fetch without a working cache', async () => {
  kvGet.mockRejectedValue(new Error('down'))
  expect((await call()).status).toBe(503)
  kvGet.mockResolvedValue(null)
  kvSet.mockRejectedValue(new Error('read only'))
  expect((await call()).status).toBe(503)
  expect(fetchMock).not.toHaveBeenCalled()
})
