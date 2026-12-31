<script setup lang="ts">
/** Searches the network for a charger, and puts its address in the settings. */
import { ActionRow, ButtonRow, changeConfig, EmptyText, errorText, FormField, getHost, NoticeBox, request, saveConfig, showError, UiCard } from '@bwp91/plugin-ui-kit'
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
  <UiCard title="Find Chargers" text="Searches the network of this Homebridge machine for OpenEO chargers.">
    <FormField v-slot="{ id }" label="Extra Subnets" hint="Optional. Only needed when the charger is on another VLAN or subnet, for example 192.168.20.0/24.">
      <input :id="id" v-model="subnets" type="text" class="form-control" aria-label="Extra subnets to search" placeholder="192.168.20.0/24" @keyup.enter="search">
    </FormField>
    <ButtonRow>
      <button type="button" class="btn btn-primary" :disabled="isSearching" @click="search">
        {{ isSearching ? 'Searching…' : 'Search' }}
      </button>
    </ButtonRow>
    <div aria-live="polite">
      <EmptyText v-if="isSearching">
        This can take up to a minute.
      </EmptyText>
      <NoticeBox v-if="problem" kind="error">
        {{ problem }}
      </NoticeBox>
      <EmptyText v-if="found && !found.length">
        No OpenEO charger found. If it is on another VLAN, add that subnet above and make sure this machine can reach it on port 80.
      </EmptyText>
      <ul v-if="found?.length" class="list-group">
        <ActionRow
          v-for="charger in found"
          :key="charger.host"
          :title="charger.host"
          :text="details(charger)"
          button-text="Use This"
          :label="`Use ${charger.host}`"
          @run="use(charger.host)"
        />
      </ul>
    </div>
  </UiCard>
</template>
