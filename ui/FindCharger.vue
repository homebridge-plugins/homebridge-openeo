<script setup lang="ts">
/** Searches the network for a charger, and puts its address in the settings. */
import { changeConfig, errorText, getHost, request, saveConfig, showError } from '@bwp91/plugin-ui-kit'
import { ref } from 'vue'

interface FoundCharger {
  host: string
  name?: string
  serial?: string
  state?: string
  version?: string
}

const subnets = ref('')
const isSearching = ref(false)
const found = ref<FoundCharger[]>()
const problem = ref('')

function details({ name, serial, state, version }: FoundCharger): string {
  return [
    name,
    serial && `Serial ${serial}`,
    version,
    state,
  ].filter(Boolean).join(' · ')
}

async function search(): Promise<void> {
  isSearching.value = true
  found.value = undefined
  problem.value = ''
  try {
    found.value = (await request<{ found: FoundCharger[] }>('/discover', { subnets: subnets.value })).found
  } catch (error) {
    problem.value = errorText(error)
  }
  isSearching.value = false
}

async function use(host: string): Promise<void> {
  try {
    await changeConfig((config) => {
      config.host = host
    })
    await saveConfig()
    getHost().toast.success(`Charger address set to ${host}. Restart Homebridge (or the child bridge) to apply.`, 'Saved')
  } catch (error) {
    showError(error, 'Could not save')
  }
}
</script>

<template>
  <section class="uk-card pb-2">
    <h6>Find charger</h6>
    <p class="uk-muted uk-small mb-2">
      Searches this Homebridge machine's network for OpenEO. If the charger is on a different VLAN or subnet, enter it below (e.g.
      <code>192.168.20.0/24</code>).
    </p>
    <div class="input-group">
      <input
        v-model="subnets"
        type="text"
        class="form-control"
        aria-label="Extra subnets to search"
        placeholder="Extra subnets to search (optional)"
        @keyup.enter="search"
      >
      <button type="button" class="btn btn-primary m-0" :disabled="isSearching" @click="search">
        {{ isSearching ? 'Searching…' : 'Search' }}
      </button>
    </div>
    <div aria-live="polite">
      <p v-if="isSearching" class="uk-muted uk-small mt-2 mb-0">
        This can take up to a minute.
      </p>
      <div v-if="problem" class="alert alert-danger mt-2 mb-0">
        {{ problem }}
      </div>
      <div v-if="found && !found.length" class="alert alert-warning mt-2 mb-0">
        No OpenEO charger found. If it’s on another VLAN, add that subnet above and make sure this machine can reach it on port 80.
      </div>
      <ul v-if="found?.length" class="list-group mt-2">
        <li v-for="charger in found" :key="charger.host" class="list-group-item d-flex justify-content-between align-items-center">
          <div class="pe-2">
            <strong>{{ charger.host }}</strong>
            <div class="text-muted uk-small">
              {{ details(charger) }}
            </div>
          </div>
          <button type="button" class="btn btn-primary m-0 py-1 text-nowrap" @click="use(charger.host)">
            Use this
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>
