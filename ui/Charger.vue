<script setup lang="ts">
/** What the charger does now, and the last charging sessions. `/status` in `lib/homebridge-ui/server.js` asks the charger. */
import { DataTable, EmptyText, errorText, formatNumber, formatWhen, NoticeBox, readConfig, request, StateBadge, StatTiles, UiCard, useConfig } from '@bwp91/plugin-ui-kit'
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

interface Badge {
  kind: 'bad' | 'good' | 'plain'
  text: string
}

const badge = computed<Badge>(() => {
  if (!answer.value) {
    return { kind: 'plain', text: '…' }
  }
  if (!answer.value.reachable) {
    return { kind: 'bad', text: 'Offline' }
  }
  const { eo_charger_state: name, eo_charger_state_id: state } = charger.value
  let found: Badge = { kind: 'plain', text: name || 'Idle' }
  if ([11, 12, 99].includes(state)) {
    found = { kind: 'good', text: 'Charging' }
  } else if (state >= 9) {
    found = {
      kind: 'plain',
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
    ? { ...found, kind: 'bad' }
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
      label: 'This Session',
      value: amount(now.eo_session_kwh, 2, ' kWh'),
    },
    typeof runtime.value.lifetimeKWh === 'number' && {
      label: 'Total (Plugin)',
      value: amount(runtime.value.lifetimeKWh, 1, ' kWh'),
    },
    {
      label: 'Charge Now',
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
      label: 'Session Cost',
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
  const hours = (session.seconds_charged ?? 0) / 3600
  return {
    cost: amount(session.cost, 2),
    kwh: amount((session.joules ?? 0) / 3600000, 2),
    started: formatWhen((session.first_timestamp ?? 0) * 1000),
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
    <UiCard :title="config?.name || 'OpenEO EV Charger'" :text="address">
      <template #aside>
        <StateBadge :kind="badge.kind">
          {{ badge.text }}
        </StateBadge>
      </template>
      <NoticeBox v-if="fault" kind="error">
        Problem: {{ fault }}
      </NoticeBox>
      <NoticeBox v-if="answer?.host && !answer.reachable" kind="warning">
        Can’t reach the charger at {{ answer.host }}{{ answer.error ? ` (${answer.error})` : '' }}. Check the address, and that this
        machine can reach it on port 80.
      </NoticeBox>
      <StatTiles v-if="answer?.reachable" :tiles="tiles" />
      <p v-if="footer" class="uk-hint">
        {{ footer }}
      </p>
    </UiCard>
    <UiCard title="Recent Charging Sessions">
      <DataTable v-if="sessions.length" :columns="['Started', ...['kWh', 'Charging', 'Cost'].map(text => ({ text, end: true }))]">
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
      </DataTable>
      <EmptyText v-else>
        {{ answer?.reachable ? 'No sessions recorded in the last 6 months.' : 'No data yet.' }}
      </EmptyText>
    </UiCard>
  </div>
</template>
