import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it } from 'vitest'

function intercepts(url: string): boolean {
  const handlers: Record<string, (e: unknown) => void> = {}
  const self = {
    location: { origin: 'https://app.test' },
    addEventListener: (name: string, fn: (e: unknown) => void) => {
      handlers[name] = fn
    },
  }
  const caches = { match: async () => ({}) }
  vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches, URL, Map })
  let responded = false
  handlers.fetch({
    request: { method: 'GET', url, mode: 'cors' },
    respondWith: () => {
      responded = true
    },
  })
  return responded
}

it('never caches API responses but still caches static assets', () => {
  expect(intercepts('https://app.test/api/dish?date=2027-01-20')).toBe(false)
  expect(intercepts('https://app.test/api/ical?url=x')).toBe(false)
  expect(intercepts('https://app.test/assets/a.js')).toBe(true)
})
