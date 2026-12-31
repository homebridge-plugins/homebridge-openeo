import { flushPromises, openPage } from '@bwp91/plugin-ui-kit/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ui from './main.js'
import sample, { chargerStatus } from './sample.js'

type Page = Awaited<ReturnType<typeof openPage>>['page']
let openPages: Page[] = []

afterEach(() => {
  openPages.forEach(page => page.unmount())
  openPages = []
  vi.useRealTimers()
  document.body.innerHTML = ''
})

async function open(data: Record<string, any> = {}, status: Record<string, any> = {}) {
  const answers = vi.fn<(body: any) => any>(() => ({
    ...chargerStatus,
    ...status,
  }))
  const opened = await openPage(ui, {
    ...sample,
    ...data,
    requests: {
      ...sample.requests,
      '/status': answers,
      ...data.requests,
    },
  }, 'OpenEO')
  openPages.push(opened.page)
  return { ...opened, answers }
}

describe('the settings page', () => {
  it('opens on the charger, and keeps all settings as they were when a user looks around and saves', async () => {
    const { click, host, text } = await open()
    expect(host.isFormShown).toBe(false)
    expect(text()).toContain('Recent Charging Sessions')
    for (const { label } of [...ui.tabs, ui.tabs[0]]) {
      await click(label)
    }
    expect(host.isFormShown).toBe(true)
    expect(host.save()).toEqual([
      { platform: 'OpenEO', ...sample.config },
    ])
  })

  it('gives a new user the first settings, and opens the settings', async () => {
    const { click, host } = await open({ config: undefined })
    await click('Continue →')
    expect(host.isFormShown).toBe(true)
    expect(host.save()).toEqual([
      { platform: 'OpenEO', name: 'EV Charger' },
    ])
  })
})

describe('my charger', () => {
  it('shows what the charger does now', async () => {
    const { answers, page, text } = await open()
    expect(answers).toHaveBeenCalledWith({ host: '192.168.1.50' })
    expect(text()).toContain('Garage Charger')
    expect(text()).toContain('192.168.1.50 · Matter energy on')
    expect(page.find('.badge').text()).toBe('Charging')
    expect(page.findAll('.uk-tile').map(tile => tile.text())).toEqual([
      '3.69 kWPower',
      '15.7 ACurrent',
      '235 VVoltage',
      '4.21 kWhThis Session',
      '812.4 kWhTotal (Plugin)',
      'On · 16 ACharge Now',
      'OnSchedule',
      'OffSolar',
      '1.23Session Cost',
    ])
    expect(text()).toContain('OpenEO v1.2.3 · Serial EO123456')
  })

  it('shows the last sessions', async () => {
    const { page } = await open()
    const rows = page.findAll('tbody tr').map(row => row.findAll('td').slice(1).map(cell => cell.text()))
    expect(rows).toEqual([
      ['4.20', '45 min', '0.76'],
      ['14.44', '4.0 h', '2.60'],
    ])
  })

  it.each([
    [5, 'Idle', 'text-bg-secondary'],
    [8, 'Cable plugged in', 'text-bg-secondary'],
    [10, 'Car connected', 'text-bg-secondary'],
    [11, 'Charging', 'text-bg-success'],
    [13, 'Charge complete', 'text-bg-secondary'],
    [99, 'Charging', 'text-bg-success'],
  ])('says what state %i means', async (state, words, color) => {
    const { page } = await open({}, {
      status: { ...chargerStatus.status, eo_charger_state_id: state },
    })
    expect(page.find('.badge').text()).toBe(words)
    expect(page.find('.badge').classes()).toContain(color)
  })

  it('shows a mains fault, also one that only the plugin knows', async () => {
    const { page, text } = await open({}, {
      status: {
        ...chargerStatus.status,
        eo_charger_state: 'mains-fault',
        eo_charger_state_id: 4,
      },
    })
    expect(text()).toContain('Problem: Charger reports a mains fault')
    expect(page.find('.badge').classes()).toContain('text-bg-danger')

    const other = await open({}, {
      runtime: {
        fault: { active: true, reason: 'Offline for 5 minutes' },
      },
    })
    expect(other.text()).toContain('Problem: Offline for 5 minutes')
  })

  it('says so when the charger does not answer, and when there is no address', async () => {
    const { page, text } = await open({}, { error: 'timed out', reachable: false, status: undefined })
    expect(page.find('.badge').text()).toBe('Offline')
    expect(text()).toContain('Can’t reach the charger at 192.168.1.50 (timed out)')
    expect(page.findAll('.uk-tile')).toEqual([])

    const other = await open({}, {
      host: null,
      reachable: false,
      source: 'none',
      status: undefined,
    })
    expect(other.text()).toContain('No charger address yet')
    expect(other.text()).not.toContain('Can’t reach')
  })

  it('asks again every 5 seconds, also after an error, and stops in another tab', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout'],
    })
    const { answers, click, text } = await open()
    expect(answers).toHaveBeenCalledTimes(1)
    answers.mockRejectedValueOnce(new Error('no server'))
    vi.advanceTimersByTime(5000)
    await flushPromises()
    expect(text()).toContain('Status unavailable: no server')
    vi.advanceTimersByTime(5000)
    await flushPromises()
    expect(answers).toHaveBeenCalledTimes(3)
    expect(text()).not.toContain('Status unavailable')

    await click('Settings')
    vi.advanceTimersByTime(20000)
    await flushPromises()
    expect(answers).toHaveBeenCalledTimes(3)
  })
})

describe('find charger', () => {
  it('saves the address of the charger that was found, and nothing else', async () => {
    const search = vi.fn(sample.requests['/discover'])
    const { answers, click, host, page, text } = await open({
      requests: { '/discover': search },
    })
    await click('Settings')
    await page.find('input').setValue('192.168.20.0/24')
    await click('Search')
    expect(search).toHaveBeenCalledWith({ subnets: '192.168.20.0/24' })
    expect(text()).toContain('Garage · Serial EO123456 · v1.2.3 · charging')

    await click('Use 192.168.1.60')
    // It is saved right away, as before
    expect(host.saved).toEqual([
      { platform: 'OpenEO', ...sample.config, host: '192.168.1.60' },
    ])
    expect(host.toasts).toMatchObject([
      { type: 'success', title: 'Saved' },
    ])
    await click('My Charger')
    expect(answers).toHaveBeenLastCalledWith({ host: '192.168.1.60' })
  })

  it('says so when nothing is found, and when the search fails', async () => {
    const search = vi.fn((): any => ({ found: [] }))
    const { click, text } = await open({
      requests: { '/discover': search },
    })
    await click('Settings')
    await click('Search')
    expect(text()).toContain('No OpenEO charger found')
    search.mockImplementation(() => {
      throw new Error('Invalid subnet')
    })
    await click('Search')
    expect(text()).toContain('Invalid subnet')
    expect(text()).not.toContain('No OpenEO charger found')
  })
})
