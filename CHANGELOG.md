# Change Log

All notable changes to `@homebridge-plugins/homebridge-openeo` will be documented in this file.

## v1.1.0 (Pending Release)

### Changed

- chore(deps): update the antfu eslint config to v11
- docs: remove the dark corners around the app icon in the logo
- chore(github): let Dependabot check for updates once a month, with small updates together
- feat(ui): use the shared settings page, where new users now see the settings form too
- fix(ui): give the settings page the same look as in the other plugins
- chore(github): use the default code scanning of github, without a workflow file
- chore(lint): turn off three old rules for vue files
- chore(deps): dependency updates

## v1.0.4 (2026-12-29)

### Changed

- fix(charger): keep showing the real on/off state when a command does not reach the charger
- fix(matter): keep the last known on/off state after a restart until the charger answers
- fix(matter): send the charger's real state again after a command, and once a minute
- fix(charger): do not show off while openeo is still starting
- fix(matter): try again to stop charging at the end time when the charger did not take it
- fix(charger): keep showing a mains fault while the connection to the charger is down
- fix(energy): keep the total kWh when the power fails while it is being saved
- fix(discovery): stay with your own charger when the automatic search finds another one
- fix(matter): also stop the schedule when the ev charger is disabled right after a restart
- fix(matter): remember the last known on/off state through a power cut
- chore(deps): dependency updates
- docs: add the certified by homebridge badge to the readme

## v1.0.3 (2026-12-27)

### Changed

- chore(deps): dependency updates

## v1.0.2 (2026-11-16)

### Changed

- chore(deps): dependency updates

## v1.0.1 (2026-11-14)

### Changed

- ci: publish releases with node.js v26, the current lts
- chore(deps): dependency updates

## v1.0.0 (2026-11-09)

### Added

- First release, from @Wazza151's OpenEO plugin
- A charge now on/off tile, a Car Connected sensor and a Charging Schedule switch
- A Charger Problem sensor that opens on a mains fault, or when the charger is offline
- Live watts and kWh over Matter, and an experimental Matter EV charger mode
- Finds the charger on the network by itself
- A status page with recent charging sessions in the Homebridge UI
