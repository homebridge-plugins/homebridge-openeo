import fs from 'node:fs'

/**
 * Replaces a file in one step, so a power cut while saving leaves the old file or the
 * new one, and never half of it.
 */
export function replaceFile(file, text) {
  const temporary = `${file}.tmp`
  fs.writeFileSync(temporary, text, { flush: true })
  fs.renameSync(temporary, file)
}

export function toBaseUrl(host) {
  return /^https?:\/\//i.test(host)
    ? host
    : `http://${host}`
}

export const toBool = v => v === true || v === 1 || (typeof v === 'string' && (v.toLowerCase() === 'true' || v === '1'))
export const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi)
export function num(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v)
    ? v
    : fallback
}
