/**
 * A pretend OpenEO charger for the tests (a JavaScript copy of the original tools/mock-openeo.py).
 * It answers the API the plugin uses, and acts like a plugged-in car that charges while
 * charge-now ("switch") is on.
 *
 * Test-only controls: charge(kWh), replug(), setFault(on), setOffline(on), setRefusing(on)
 * and setStarting(on) (no answer at all, an error for each change, or no settings yet), hold(url) and stop().
 * `settings` lists every /setsettings body received.
 */
import http from 'node:http'
import process from 'node:process'

export async function startFakeCharger({ serial = 'EO123456', port = 0 } = {}) {
  const db = {
    switch: { on: 'False', amps: '16', enabled: 'True' },
    scheduler: { enabled: 'True', schedule: '[]' },
    loadmanagement: { enabled: 'True', solar_enable: 'False' },
  }
  const session = { kwh: 4.21, ts: 1761300000 }
  const flags = {
    fault: false,
    plugged: true,
    offline: false,
    refusing: false,
    starting: false,
  }
  const holds = {}
  const settings = []
  const b = v => String(v).toLowerCase() === 'true' || v === '1'

  const status = () => {
    const on = b(db.switch.on)
    const amps = Math.trunc(Number(db.switch.amps))
    const req = on && flags.plugged
      ? amps
      : 0
    let id = flags.plugged
      ? (req ? 12 : 10)
      : 5
    // like OpenEO's chargersession.py: while no car is connected (state below 9) it resets
    // the session, and its timestamp, on every loop
    if (!flags.plugged) {
      session.kwh = 0
      session.ts += 5
    }
    if (flags.fault) {
      id = 4
    }
    return {
      eo_serial_number: serial,
      app_version: 'v1.2.3',
      eo_charger_state_id: id,
      eo_charger_state: flags.fault
        ? 'mains-fault'
        : req
          ? 'charging'
          : flags.plugged ? 'car-connected' : 'idle',
      eo_session_cost: 1.23,
      charger_name: 'Garage',
      eo_amps_requested: req,
      eo_current_vehicle: req * 0.98,
      eo_power_delivered: Math.round(req * 0.98 * 235) / 1000,
      eo_live_voltage: 235.0,
      eo_session_kwh: Math.round(session.kwh * 1000) / 1000,
      eo_session_timestamp: session.ts,
      eo_overall_limit_current: 32,
    }
  }
  const config = () => ({
    switch: {
      enabled: true,
      on: b(db.switch.on),
      amps: Math.trunc(Number(db.switch.amps)),
      retain_state_on_startup: true,
    },
    scheduler: {
      enabled: b(db.scheduler.enabled),
      schedule: [],
    },
    loadmanagement: {
      enabled: true,
      solar_enable: b(db.loadmanagement.solar_enable),
    },
  })

  const requests = {}
  const server = http.createServer((req, res) => {
    if (flags.offline) {
      req.socket.destroy()
      return
    }
    requests[req.url] = (requests[req.url] || 0) + 1
    // the answer is made now, and sent once a hold on this address is let go
    const held = holds[req.url]
    delete holds[req.url]
    const send = async (obj, code = 200) => {
      const body = JSON.stringify(obj)
      await held
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(body)
    }
    if (req.method === 'GET' && req.url === '/getstatus') {
      return send(status())
    }
    if (req.method === 'GET' && req.url === '/getconfig') {
      // while OpenEO starts it has not loaded its modules, so it has no settings to tell
      return send(flags.starting
        ? {}
        : config())
    }
    if (req.method === 'GET' && req.url === '/getsessiondata') {
      return send([
        {
          first_timestamp: 1761210000,
          last_timestamp: 1761230000,
          joules: 52_000_000,
          seconds_charged: 14400,
          cost: 2.6,
        },
        {
          first_timestamp: 1761390000,
          last_timestamp: 1761400000,
          joules: 15_120_000,
          seconds_charged: 2700,
          cost: 0.76,
        },
      ])
    }
    if (req.method === 'POST' && req.url === '/setsettings') {
      let body = ''
      req.on('data', (c) => {
        body += c
      })
      req.on('end', () => {
        if (flags.refusing) {
          send({ status: 'error' }, 500)
          return
        }
        settings.push(body)
        for (const [k, v] of new URLSearchParams(body)) {
          const [module, key] = k.split(':')
          db[module] = db[module] || {}
          db[module][key] = v
        }
        send({
          status: 'success',
          config: config(),
        })
      })
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve))

  return {
    host: `127.0.0.1:${server.address().port}`,
    port: server.address().port,
    db,
    settings,
    requests,
    charge(kwh = 1.5) {
      session.kwh += kwh
    },
    replug() {
      session.kwh = 0.5
      session.ts += 1000
    },
    setFault(on) {
      flags.fault = on
    },
    setOffline(on) {
      flags.offline = on
      if (on) {
        server.closeAllConnections()
      }
    },
    setRefusing(on) {
      flags.refusing = on
    },
    setStarting(on) {
      flags.starting = on
    },
    /** Keeps the next answer from this address back, until the function it returns is called. */
    hold(url) {
      let release
      holds[url] = new Promise((resolve) => {
        release = resolve
      })
      return release
    },
    setPlugged(on) {
      flags.plugged = on
    },
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

// Run on its own to try the plugin without a charger: node test/fake-openeo-charger.js 8080
if (import.meta.url === `file://${process.argv[1]}`) {
  startFakeCharger({ port: Number(process.argv[2]) || 8080 }).then((fake) => {
    process.stdout.write(`Pretend OpenEO charger on http://${fake.host}\n`)
  })
}
