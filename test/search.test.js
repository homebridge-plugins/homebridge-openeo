/**
 * The automatic search, in a home where another OpenEO charger can answer too. The search
 * itself is a stand-in that finds the chargers in `found`.
 */
import fs from 'node:fs'
import path from 'node:path'

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { startFakeCharger } from './fake-openeo-charger.js'
import { boot, loadHomebridge, serialise, useStorage } from './harness.js'

const search = vi.hoisted(() => ({ found: [] }))
vi.mock('../lib/discovery.js', () => ({
  discover: async () => search.found,
}))

let storage
let chargers
let run

async function addCharger(options) {
  const charger = await startFakeCharger(options)
  chargers.push(charger)
  return charger
}
function answers(...list) {
  search.found = list.map(([serial, { host }]) => ({ serial, host }))
}
const plugin = () => run.platform.charger
const baseUrl = () => plugin().client.baseUrl
const savedAddress = () => JSON.parse(fs.readFileSync(path.join(storage, 'openeo-discovered.json'), 'utf8'))
const warnings = () => run.log.lines.filter(l => l.startsWith('[warn]') && l.includes('Not switching'))

async function start(extra = {}, cached = []) {
  run = boot({
    platform: 'OpenEO',
    name: 'EV Charger',
    matter: false,
    timeout: 1,
    ...extra,
  }, { cached })
  await vi.waitFor(() => expect(plugin()).toBeDefined())
  await plugin().firstPoll
}

/** Restarts Homebridge with the accessory it saved. */
async function restart(extra) {
  const cached = serialise(run.all)
  run.api.signalShutdown()
  await start(extra, cached)
}

/** The charger has been away for longer than the plugin waits before it searches again. */
async function searchAgain() {
  const c = plugin()
  c.lastSeen = Date.now() - 130_000
  c.lastDiscovery = 0
  const searched = vi.spyOn(c, 'runDiscovery')
  await c.poll()
  expect(searched).toHaveBeenCalled()
  await searched.mock.results[0].value
  await c.poll()
}

beforeAll(async () => {
  await loadHomebridge()
  storage = useStorage()
})

beforeEach(() => {
  for (const file of fs.readdirSync(storage)) {
    fs.rmSync(path.join(storage, file), { recursive: true })
  }
  chargers = []
})

afterEach(async () => {
  run?.api.signalShutdown()
  run = undefined
  await Promise.all(chargers.map(c => c.stop()))
})

describe('automatic search', () => {
  it('stays with its own charger when only another one answers, and says how to use that one', async () => {
    const first = await addCharger({ serial: 'EO1' })
    const second = await addCharger({ serial: 'EO2' })
    answers(['EO1', first])
    await start()
    expect(plugin().state.reachable).toBe(true)

    first.setOffline(true)
    answers(['EO2', second])
    await searchAgain()
    expect(plugin().state.reachable).toBe(false)
    expect(baseUrl()).toBe(`http://${first.host}`)
    expect(savedAddress().host).toBe(first.host)
    expect(second.requests).toEqual({})
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0]).toContain(second.host)
    expect(warnings()[0]).toContain('EO1')
    expect(warnings()[0]).toContain('"Charger address"')
    // both off now: that is not a matter of another charger any more
    answers()
    await searchAgain()
    expect(plugin().fault.reason).not.toContain('another')

    first.setOffline(false)
    await plugin().setSwitch(true)
    expect(first.settings).toHaveLength(1)
    await plugin().poll()
    expect(plugin().state.reachable).toBe(true)
  })

  it('follows its own charger to a new address, also when another one is found first', async () => {
    const old = await addCharger({ serial: 'EO1' })
    answers(['EO1', old])
    await start()
    old.setOffline(true)
    const moved = await addCharger({ serial: 'EO1' })
    const other = await addCharger({ serial: 'EO2' })
    answers(['EO2', other], ['EO1', moved])
    await searchAgain()
    expect(baseUrl()).toBe(`http://${moved.host}`)
    expect(plugin().state.reachable).toBe(true)
    expect(warnings()).toEqual([])
  })

  it('does not read or change another charger that has taken over the address', async () => {
    const first = await addCharger({ serial: 'EO1' })
    answers(['EO1', first])
    await start()
    await first.stop()
    chargers = []
    const other = await addCharger({ serial: 'EO2', port: first.port })
    await plugin().poll()
    await plugin().poll()
    expect(plugin().state.reachable).toBe(false)
    expect(warnings()).toHaveLength(1)
    await expect(plugin().setSwitch(true)).rejects.toThrow('another OpenEO charger')
    expect(other.settings).toEqual([])

    await restart()
    expect(plugin().state.reachable).toBe(false)
    expect(warnings()).toHaveLength(1)
  })

  it('uses a new charger once its address is entered, and keeps it when the address is blank again', async () => {
    const old = await addCharger({ serial: 'EO1' })
    answers(['EO1', old])
    await start()
    old.setOffline(true)
    const replacement = await addCharger({ serial: 'EO2' })
    answers(['EO2', replacement])

    await restart({ host: replacement.host })
    expect(plugin().state.reachable).toBe(true)
    expect(warnings()).toEqual([])

    await restart()
    await searchAgain()
    expect(plugin().state.reachable).toBe(true)
    expect(baseUrl()).toBe(`http://${replacement.host}`)
    expect(warnings()).toEqual([])
  })

  it('tells it on the status page too', async () => {
    const first = await addCharger({ serial: 'EO1' })
    answers(['EO1', first])
    await start({ offlineAlertMinutes: 1 })
    first.setOffline(true)
    answers(['EO2', await addCharger({ serial: 'EO2' })])
    await searchAgain()
    const { fault } = JSON.parse(fs.readFileSync(path.join(storage, 'openeo-runtime.json'), 'utf8'))
    expect(fault).toMatchObject({
      active: true,
      reason: expect.stringContaining('another OpenEO charger answers'),
    })
  })

  it('goes on with the charger it used before this check, whatever serial number was saved for it', async () => {
    const charger = await addCharger({ serial: 'EO2' })
    fs.writeFileSync(path.join(storage, 'openeo-discovered.json'), JSON.stringify({ host: charger.host, serial: 'EO1' }))
    await start()
    expect(plugin().state.reachable).toBe(true)
    expect(warnings()).toEqual([])
  })

  it('keeps the old saved address when the power fails while the new one is being saved', async () => {
    const old = await addCharger({ serial: 'EO1' })
    answers(['EO1', old])
    await start()
    old.setOffline(true)
    answers(['EO1', await addCharger({ serial: 'EO1' })])
    const write = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation((file, text) => {
      write(file, text.slice(0, 5))
      throw new Error('power cut')
    })
    try {
      await plugin().runDiscovery()
    } finally {
      vi.restoreAllMocks()
    }
    expect(savedAddress()).toMatchObject({ host: old.host, serial: 'EO1' })
  })
})
