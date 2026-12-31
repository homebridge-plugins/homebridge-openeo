/** Made-up data for the preview and the tests. */

export const chargerStatus = {
  host: '192.168.1.50',
  reachable: true,
  source: 'config',
  config: {
    loadmanagement: { enabled: true, solar_enable: false },
    scheduler: { enabled: true, schedule: [] },
    switch: { amps: 16, on: true },
  },
  runtime: { lifetimeKWh: 812.4, matter: true, matterType: 'outlet' },
  sessions: [
    {
      cost: 0.76,
      first_timestamp: 1798560000,
      joules: 15120000,
      seconds_charged: 2700,
    },
    {
      cost: 2.6,
      first_timestamp: 1798480000,
      joules: 52000000,
      seconds_charged: 14400,
    },
  ],
  status: {
    app_version: 'v1.2.3',
    eo_charger_state: 'charging',
    eo_charger_state_id: 12,
    eo_current_vehicle: 15.7,
    eo_live_voltage: 235,
    eo_power_delivered: 3.69,
    eo_serial_number: 'EO123456',
    eo_session_cost: 1.23,
    eo_session_kwh: 4.21,
  },
}

export default {
  config: {
    name: 'Garage Charger',
    host: '192.168.1.50',
    pollInterval: 20,
  },
  requests: {
    '/discover': (): any => ({
      found: [
        {
          host: '192.168.1.60',
          name: 'Garage',
          serial: 'EO123456',
          state: 'charging',
          version: 'v1.2.3',
        },
      ],
    }),
    '/status': (): any => chargerStatus,
  },
}
