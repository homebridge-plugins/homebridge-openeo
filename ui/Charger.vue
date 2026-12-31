<script setup lang="ts">
/** What the charger does now, and the last charging sessions. `/status` in `lib/homebridge-ui/server.js` asks the charger. */
import { ChartCard, errorText, formatNumber, readConfig, request, StatTiles, useConfig } from '@bwp91/plugin-ui-kit'
import { computed, onMounted, onUnmounted, ref } from 'vue'

interface Session {
  cost?: number
  first_timestamp?: number
  joules?: number
  seconds_charged?: number
}

interface Status {
  host: string | null
  source: 'config' | 'discovered' | 'none'
  reachable: boolean
  error?: string
  config?: { switch?: any, scheduler?: any, loadmanagement?: any }
  /** What the plugin wrote down itself. */
  runtime?: any
  sessions?: Session[]
  /** What OpenEO says. */
  status?: any
}

const REFRESH_MS = 5000

const config = useConfig()
const answer = ref<Status>()
const updatedAt = ref('')
const problem = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
let isGone = false

const runtime = computed(() => answer.value?.runtime ?? {})
const charger = computed(() => answer.value?.status ?? {})

function isOn(value: unknown): boolean {
  return value === 1 || String(value).toLowerCase() === 'true'
}

function onOff(value: unknown): string {
  return isOn(value)
    ? 'On'
    : 'Off'
}

function amount(value: unknown, digits: number, unit = ''): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${formatNumber(value, digits)}${unit}`
    : '–'
}

function ago(time: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(time).getTime()) / 1000))
  if (seconds < 60) {
    return `${seconds}s ago`
  }
  return seconds < 3600
    ? `${Math.round(seconds / 60)} min ago`
    : new Date(time).toLocaleString()
}

const address = computed(() => {
  if (problem.value) {
    return `Status unavailable: ${problem.value}`
  }
  if (!answer.value) {
    return 'Loading…'
  }
  if (!answer.value.host) {
    return 'No charger address yet. Search for the charger in the Settings tab, or enter its address there.'
  }
  const { matter, matterType } = runtime.value
  return [
    answer.value.host,
    answer.value.source === 'discovered' && 'auto-discovered',
    matter && (matterType === 'evCharger'
      ? 'Matter EV charger (experimental)'
      : 'Matter energy on'),
  ].filter(Boolean).join(' · ')
})

const fault = computed(() => {
  const { eo_charger_state_id: state } = charger.value
  if (answer.value?.reachable && (state === 3 || state === 4)) {
    return 'Charger reports a mains fault'
  }
  return runtime.value.fault?.active
    ? runtime.value.fault.reason
    : ''
})

const badge = computed(() => {
  if (!answer.value) {
    return { color: 'secondary', text: '…' }
  }
  if (!answer.value.reachable) {
    return { color: 'danger', text: 'Offline' }
  }
  const { eo_charger_state: name, eo_charger_state_id: state } = charger.value
  let found = { color: 'secondary', text: name || 'Idle' }
  if ([11, 12, 99].includes(state)) {
    found = { color: 'success', text: 'Charging' }
  } else if (state >= 9) {
    found = {
      color: 'primary',
      text: state === 13 || state === 14
        ? 'Charge complete'
        : 'Car connected',
    }
  } else if (state === 7 || state === 8) {
    found.text = 'Cable plugged in'
  } else if (state === 5 || state === 6) {
    found.text = 'Idle'
  }
  return fault.value
    ? { ...found, color: 'danger' }
    : found
})

const tiles = computed(() => {
  const { loadmanagement = {}, scheduler = {}, switch: chargeNow = {} } = answer.value?.config ?? {}
  const now = charger.value
  return [
    {
      label: 'Power',
      value: amount(now.eo_power_delivered, 2, ' kW'),
    },
    {
      label: 'Current',
      value: amount(now.eo_current_vehicle, 1, ' A'),
    },
    {
      label: 'Voltage',
      value: amount(now.eo_live_voltage, 0, ' V'),
    },
    {
      label: 'This session',
      value: amount(now.eo_session_kwh, 2, ' kWh'),
    },
    typeof runtime.value.lifetimeKWh === 'number' && {
      label: 'Total (plugin)',
      value: amount(runtime.value.lifetimeKWh, 1, ' kWh'),
    },
    {
      label: 'Charge now',
      value: isOn(chargeNow.on)
        ? `On · ${chargeNow.amps} A`
        : 'Off',
    },
    {
      label: 'Schedule',
      value: onOff(scheduler.enabled),
    },
    'solar_enable' in loadmanagement && {
      label: 'Solar',
      value: onOff(loadmanagement.solar_enable),
    },
    now.eo_session_cost > 0 && {
      label: 'Session cost',
      value: amount(now.eo_session_cost, 2),
    },
  ].filter(tile => !!tile)
})

const footer = computed(() => {
  if (!answer.value?.reachable) {
    return runtime.value.lastSeen
      ? `Plugin last saw the charger ${ago(runtime.value.lastSeen)}`
      : ''
  }
  const { app_version: version, eo_serial_number: serial } = charger.value
  return [`Updated ${updatedAt.value}`, version && `OpenEO ${version}`, serial && `Serial ${serial}`].filter(Boolean).join(' · ')
})

const sessions = computed(() => (answer.value?.sessions ?? []).map((session) => {
  const start = new Date((session.first_timestamp ?? 0) * 1000)
  const hours = (session.seconds_charged ?? 0) / 3600
  return {
    cost: amount(session.cost, 2),
    kwh: amount((session.joules ?? 0) / 3600000, 2),
    started: `${start.toLocaleDateString()} ${start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    time: hours >= 1
      ? `${formatNumber(hours, 1)} h`
      : `${Math.round(hours * 60)} min`,
  }
}))

async function refresh(): Promise<void> {
  try {
    const newAnswer = await request<Status>('/status', { host: (await readConfig())?.host })
    // Keep the sessions on the page while the charger does not answer
    answer.value = {
      ...newAnswer,
      sessions: newAnswer.reachable
        ? newAnswer.sessions
        : answer.value?.sessions,
    }
    updatedAt.value = new Date().toLocaleTimeString()
    problem.value = ''
  } catch (error) {
    problem.value = errorText(error)
  }
  if (!isGone) {
    timer = setTimeout(refresh, REFRESH_MS)
  }
}

onMounted(refresh)
onUnmounted(() => {
  isGone = true
  clearTimeout(timer)
})
</script>

<template>
  <div>
    <section class="uk-card">
      <div class="d-flex justify-content-between align-items-start mb-2">
        <div class="pe-2">
          <h6>{{ config?.name || 'OpenEO EV Charger' }}</h6>
          <div class="uk-muted uk-small">
            {{ address }}
          </div>
        </div>
        <span class="badge rounded-pill" :class="`bg-${badge.color} badge-${badge.color}`">{{ badge.text }}</span>
      </div>
      <div v-if="fault" class="alert alert-danger" role="alert">
        Problem: {{ fault }}
      </div>
      <div v-if="answer?.host && !answer.reachable" class="alert alert-warning" role="alert">
        Can’t reach the charger at {{ answer.host }}{{ answer.error ? ` (${answer.error})` : '' }}. Check the address, and that this
        machine can reach it on port 80.
      </div>
      <StatTiles v-if="answer?.reachable" :tiles="tiles" />
      <div v-if="footer" class="uk-muted uk-small mb-1">
        {{ footer }}
      </div>
    </section>
    <ChartCard title="Recent charging sessions">
      <table v-if="sessions.length" class="uk-small-table mb-2">
        <thead>
          <tr>
            <th scope="col">
              Started
            </th>
            <th v-for="title in ['kWh', 'Charging', 'Cost']" :key="title" scope="col" class="text-end">
              {{ title }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(session, index) in sessions" :key="index">
            <td>{{ session.started }}</td>
            <td class="text-end">
              {{ session.kwh }}
            </td>
            <td class="text-end">
              {{ session.time }}
            </td>
            <td class="text-end">
              {{ session.cost }}
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else class="uk-muted uk-small mb-2">
        {{ answer?.reachable ? 'No sessions recorded in the last 6 months.' : 'No data yet.' }}
      </p>
    </ChartCard>
  </div>
</template>
