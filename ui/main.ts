import { definePluginUi, settingsTab, supportTab } from '@bwp91/plugin-ui-kit'

import logo from '../branding/Homebridge_x_OpenEO.svg'
import Charger from './Charger.vue'
import FindCharger from './FindCharger.vue'

export default definePluginUi({
  name: 'homebridge-openeo',
  logo: { src: logo, width: '60%' },
  firstConfig: { name: 'EV Charger' },
  opens: 'charger',
  tabs: [
    settingsTab({ component: FindCharger }),
    { id: 'charger', component: Charger, label: 'My Charger' },
    supportTab(),
  ],
})
