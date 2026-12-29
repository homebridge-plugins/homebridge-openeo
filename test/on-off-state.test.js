/**
 * An outlet must never say "off" while the car charges: what the plugin sends to HomeKit
 * and Matter when a command fails, when the charger drops off the network and at a restart.
 */
import fs from 'node:fs'
import path from 'node:path'

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { OpenEOCharger } from '../lib/charger.js'
import { startFakeCharger } from './fake-openeo-charger.js'
import { boot, loadHomebridge, serialise, sleep, useStorage } from './harness.js'
import { makeMatter, withMatter } from './matter-stand-in.js'

let charger
let run
let storage

function cfg(extra = {}) {
  return {
    platform: 'OpenEO',
    name: 'EV Charger',
    host: charger.host,
    timeout: 1,
    ...extra,
  }
}

function start(config, { matterOn = true, ...options } = {}) {
  let m
  run = boot(config, {
    setup: (api) => {
      m = makeMatter(api, options)
      withMatter(m, matterOn)(api)
    },
    cached: options.cached,
    restore: (platform) => {
      for (const a of options.restored || []) {
        platform.configureMatterAccessory(a)
      }
    },
  })
  run.m = m
  return run
}

const plugin = () => run.platform.charger
function published() {
  return [
    ...run.m.registered.values(),
  ].find(a => !a.restored)
}
const matterOn = () => published().state.onOff.onOff
const tap = name => run.m.command(published().UUID, name)
const connected = () => vi.waitFor(() => expect(plugin()?.state.reachable).toBe(true), { timeout: 5000 })
const onMatter = () => vi.waitFor(() => expect(published()).toBeDefined(), { timeout: 5000 })

/** Every value a characteristic sends to Apple Home from now on. */
function sentBy(subtype, type) {
  const values = []
  run.all[0].services.find(s => s.subtype === subtype)
    .getCharacteristic(run.hap.Characteristic[type])
    .on('change', ({ newValue }) => values.push(newValue))
  return values
}

function characteristic(subtype, type) {
  return run.all[0].services.find(s => s.subtype === subtype).getCharacteristic(run.hap.Characteristic[type])
}

beforeAll(async () => {
  await loadHomebridge()
  storage = useStorage()
})

beforeEach(async () => {
  for (const file of fs.readdirSync(storage)) {
    fs.rmSync(path.join(storage, file), { recursive: true })
  }
  charger = await startFakeCharger()
  charger.db.switch.on = 'True' // the car is charging
})

afterEach(async () => {
  run?.api.signalShutdown()
  run = undefined
  await charger.stop()
})

describe('a command that fails', () => {
  it('leaves the matter outlet on when the off command does not reach the charger', async () => {
    start(cfg())
    await onMatter()
    await plugin().poll()
    expect(matterOn()).toBe(true)

    charger.setOffline(true)
    await expect(tap('off')).rejects.toThrow()
    await plugin().poll()
    await plugin().poll()
    expect(matterOn()).toBe(true)
  })

  it('leaves the matter outlet on when a poll comes in while the off command is still waiting', async () => {
    start(cfg())
    await onMatter()
    await plugin().poll()

    charger.setRefusing(true)
    const release = charger.hold('/setsettings')
    const off = tap('off')
    await plugin().poll()
    expect(matterOn()).toBe(true)
    release()
    await expect(off).rejects.toThrow()
    charger.setOffline(true)
    await plugin().poll()
    expect(matterOn()).toBe(true)
  })

  it('never sends off to homekit when the off command fails', async () => {
    start(cfg({ exposeCurrentControl: true }), { matterOn: false })
    await connected()
    const outlet = sentBy('charger', 'On')
    const inUse = sentBy('charger', 'OutletInUse')
    const fan = sentBy('current', 'Active')

    charger.setRefusing(true)
    await expect(characteristic('charger', 'On').handleSetRequest(false)).rejects.toBeDefined()
    await expect(characteristic('current', 'Active').handleSetRequest(0)).rejects.toBeDefined()
    await plugin().poll()
    expect(await characteristic('charger', 'On').handleGetRequest()).toBe(true)

    charger.setOffline(true)
    await plugin().poll()
    await expect(characteristic('charger', 'On').handleSetRequest(false)).rejects.toBeDefined()
    await expect(characteristic('charger', 'On').handleGetRequest()).rejects.toBeDefined()
    expect([
      ...outlet,
      ...inUse,
      ...fan,
    ].filter(value => !value)).toEqual([])
  })

  it('sends nothing made up to homekit when a tap fails before the charger has answered once', async () => {
    charger.setOffline(true)
    start(cfg(), { matterOn: false })
    await vi.waitFor(() => expect(plugin()).toBeDefined())
    await plugin().firstPoll
    for (const [subtype, type] of [
      ['charger', 'On'],
      ['charger', 'OutletInUse'],
      ['car', 'OccupancyDetected'],
      ['schedule', 'On'],
    ]) {
      characteristic(subtype, type).value = 'cached'
    }
    const sent = [
      sentBy('charger', 'On'),
      sentBy('charger', 'OutletInUse'),
      sentBy('car', 'OccupancyDetected'),
      sentBy('schedule', 'On'),
    ]
    await expect(characteristic('charger', 'On').handleSetRequest(false)).rejects.toBeDefined()
    expect(sent.flat()).toEqual([])
  })

  it('keeps the schedule switch and the charge current as they were when a change fails', async () => {
    start(cfg({ exposeCurrentControl: true }), { matterOn: false })
    await connected()
    charger.setRefusing(true)
    await expect(characteristic('schedule', 'On').handleSetRequest(false)).rejects.toBeDefined()
    expect(plugin().state.schedulerEnabled).toBe(true)
    await expect(characteristic('current', 'RotationSpeed').handleSetRequest(75)).rejects.toBeDefined()
    expect(plugin().state.switchAmps).toBe(16)
    expect(await characteristic('current', 'RotationSpeed').handleGetRequest()).toBe(50)
  })

  it('keeps the ev charger enabled, and its current, when a matter command fails', async () => {
    start(cfg({ matterDeviceType: 'evCharger' }))
    await onMatter()
    await plugin().poll()
    const evse = published()
    expect(evse.state.energyEvse.supplyState).toBe(1)

    charger.setRefusing(true)
    await expect(evse.handlers.energyEvse.disable()).rejects.toThrow()
    await expect(evse.handlers.energyEvse.enableCharging({ maximumChargeCurrent: 20000 })).rejects.toThrow()
    await expect(evse.handlers.energyEvseMode.changeToMode({ newMode: 0 })).rejects.toThrow()
    charger.setOffline(true)
    await plugin().poll()
    expect(evse.state.energyEvse).toMatchObject({ supplyState: 1, maximumChargeCurrent: 16000 })
    expect(evse.state.energyEvseMode.currentMode).toBe(1)
  })
})

describe('a command that works', () => {
  it('shows on again in matter when the charger is still on after an off command', async () => {
    start(cfg())
    await onMatter()
    await plugin().poll()
    await tap('off')
    expect(matterOn()).toBe(false)
    charger.db.switch.on = 'True' // turned on again on the charger's own page
    await plugin().poll()
    expect(matterOn()).toBe(true)
  })

  it('sends the on/off state to matter again after a minute, also when it did not change', async () => {
    start(cfg())
    await onMatter()
    await plugin().poll()
    published().state.onOff.onOff = false
    await plugin().poll()
    expect(matterOn()).toBe(false)
    plugin().matterLast.onOffPush -= 60_000
    await plugin().poll()
    expect(matterOn()).toBe(true)
  })

  it('shows the ev charger as enabled again when the charger is still on after a disable', async () => {
    start(cfg({ matterDeviceType: 'evCharger' }))
    await onMatter()
    await plugin().poll()
    const evse = published()
    await evse.handlers.energyEvse.disable()
    evse.state.energyEvse.supplyState = 0 // as Homebridge does after the handler
    evse.state.energyEvseMode.currentMode = 0
    charger.db.switch.on = 'True'
    charger.db.scheduler.enabled = 'True'
    await plugin().poll()
    expect(evse.state.energyEvse.supplyState).toBe(1)
    expect(evse.state.energyEvseMode.currentMode).toBe(1)
  })

  it('turns the charger off on a toggle while matter shows on, also when it is off already', async () => {
    start(cfg())
    await onMatter()
    await plugin().poll()
    plugin().state.switchOn = false // turned off a moment ago, and not in Matter yet
    await tap('toggle')
    expect(matterOn()).toBe(false)
    expect(charger.db.switch.on).toBe('false')
  })
})

describe('an answer that cannot be used', () => {
  it('does not show off while openeo is still starting and has no settings yet', async () => {
    start(cfg({ hapOutletWithMatter: true }))
    await onMatter()
    await plugin().poll()
    const outlet = sentBy('charger', 'On')
    charger.setStarting(true)
    await plugin().poll()
    expect(matterOn()).toBe(true)
    expect(outlet.filter(value => !value)).toEqual([])
    await expect(characteristic('charger', 'On').handleGetRequest()).rejects.toBeDefined()

    charger.setStarting(false)
    await plugin().poll()
    expect(await characteristic('charger', 'On').handleGetRequest()).toBe(true)
  })

  it('does not go back to off on an answer from before the on command', async () => {
    charger.db.switch.on = 'False'
    start(cfg())
    await onMatter()
    await plugin().poll()
    const release = charger.hold('/getstatus')
    const old = plugin().poll()
    await sleep(100) // the charger has made both answers, with "off" in them
    await tap('on')
    release()
    await old
    expect(plugin().state.switchOn).toBe(true)
    expect(matterOn()).toBe(true)
  })
})

describe('a restart', () => {
  /** The matter accessory as Homebridge saves it while the car charges. */
  async function savedWhileCharging(config) {
    start(config)
    await onMatter()
    await plugin().poll()
    const { UUID, displayName, serialNumber, state } = published()
    run.api.signalShutdown()
    const clusters = structuredClone(state)
    return {
      UUID,
      displayName,
      serialNumber,
      clusters,
      declared: structuredClone(clusters),
    }
  }

  it('keeps the matter outlet on while the charger is offline, and shows the real state once it is back', async () => {
    const saved = await savedWhileCharging(cfg())
    charger.setOffline(true)
    start(cfg(), {
      restored: [saved],
    })
    await onMatter()
    expect(matterOn()).toBe(true)
    await plugin().poll()
    expect(matterOn()).toBe(true)

    charger.setOffline(false)
    charger.db.switch.on = 'False'
    await plugin().poll()
    expect(matterOn()).toBe(false)
  })

  it('shows on again when homebridge took an off command before the plugin was ready', async () => {
    const saved = await savedWhileCharging(cfg())
    charger.setOffline(true)
    start(cfg(), {
      restored: [saved],
    })
    await run.m.command(saved.UUID, 'off')
    expect(run.m.registered.get(saved.UUID).state.onOff.onOff).toBe(false)
    await onMatter()
    await vi.waitFor(() => expect(matterOn()).toBe(true))
  })

  it.each([
    [
      'outlet',
      () => published().state.onOff.onOff,
      true,
    ],
    [
      'evCharger',
      () => published().state.energyEvse.supplyState,
      1,
    ],
  ])('shows the last known state of the %s after a power cut, not the older one homebridge has', async (matterDeviceType, shown, on) => {
    charger.db.switch.on = 'False'
    charger.db.scheduler.enabled = 'False'
    const saved = await savedWhileCharging(cfg({ matterDeviceType }))
    const before = run
    // the car starts to charge later, which only the plugin saves before the power cut
    start(cfg({ matterDeviceType }), {
      cached: serialise(before.all),
      restored: [saved],
    })
    await onMatter()
    const updates = vi.spyOn(run.api, 'updatePlatformAccessories')
    charger.db.switch.on = 'True'
    await plugin().poll()
    await plugin().poll()
    const saves = updates.mock.calls.length
    const cached = serialise(run.all)
    run.api.signalShutdown()

    charger.setOffline(true)
    start(cfg({ matterDeviceType }), {
      cached,
      restored: [saved],
    })
    await onMatter()
    await vi.waitFor(() => expect(shown()).toBe(on))
    expect(saves).toBe(1) // only at the change, not at each poll
  })

  it('sends the real state as soon as the outlet is published, not at the next poll', async () => {
    const saved = await savedWhileCharging(cfg())
    saved.clusters.onOff.onOff = false
    start(cfg({ pollInterval: 300 }), {
      restored: [saved],
    })
    await onMatter()
    await vi.waitFor(() => expect(matterOn()).toBe(true), { timeout: 1000 })
  })

  it('adds an outlet that is new to matter only once the charger has told its state', async () => {
    charger.setOffline(true)
    start(cfg())
    await vi.waitFor(() => expect(plugin()).toBeDefined())
    await plugin().firstPoll
    await plugin().poll()
    expect(published()).toBeUndefined()

    charger.setOffline(false)
    await plugin().poll()
    await onMatter()
    expect(matterOn()).toBe(true)
    expect(published().serialNumber).toBe('EO123456')
  })

  it('keeps the ev charger enabled, and its mode, while the charger is offline', async () => {
    const saved = await savedWhileCharging(cfg({ matterDeviceType: 'evCharger' }))
    expect(saved.clusters.energyEvse.supplyState).toBe(1)
    charger.setOffline(true)
    start(cfg({ matterDeviceType: 'evCharger' }), {
      restored: [saved],
    })
    await onMatter()
    await plugin().poll()
    expect(published().state.energyEvse).toMatchObject({ state: null, supplyState: 1, maximumChargeCurrent: 16000 })
    expect(published().state.energyEvseMode.currentMode).toBe(1)
  })

  it('stops the schedule too when the ev charger is disabled before the charger has told its settings', async () => {
    const saved = await savedWhileCharging(cfg({ matterDeviceType: 'evCharger' }))
    charger.setOffline(true)
    start(cfg({ matterDeviceType: 'evCharger' }), {
      restored: [saved],
    })
    await onMatter()
    charger.setOffline(false)
    await published().handlers.energyEvse.disable()
    expect(charger.db.switch.on).toBe('false')
    expect(charger.db.scheduler.enabled).toBe('false')
  })

  it('shows no response in homekit, not off, when matter does not start while the charger is offline', async () => {
    const wait = OpenEOCharger.matterRetryMs
    OpenEOCharger.matterRetryMs = 10
    try {
      const saved = await savedWhileCharging(cfg())
      charger.setOffline(true)
      start(cfg(), {
        restored: [saved],
        startingRefusals: 100,
      })
      await vi.waitFor(() => expect(plugin()?.outlet).toBeTruthy(), { timeout: 3000 })
      await expect(characteristic('charger', 'On').handleGetRequest()).rejects.toBeDefined()
    } finally {
      OpenEOCharger.matterRetryMs = wait
    }
  })
})
