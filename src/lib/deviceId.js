/**
 * This browser's id, for "one device per quiz sitting" (lib/quizAttempts.js
 * attemptOnOtherDevice). Random, kept in localStorage, never sent anywhere but
 * the student's own attempt document. It names a browser, not a person -- a
 * second browser or a cleared cache is "another device", which is the point.
 *
 * Storage can be unavailable (private window, blocked site data); then the id
 * lives for this page load only, which still keeps a phone from taking over
 * the attempt while this tab is open.
 */
const KEY = 'activklass.device_id'
let memo = null

function fresh() {
  const bytes = new Uint8Array(12)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return 'w-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export const DEVICE_KIND = 'web'

export function getDeviceId() {
  if (memo) return memo
  try {
    const stored = globalThis.localStorage?.getItem(KEY)
    if (stored) return (memo = stored)
  } catch { /* storage blocked: fall through to a page-load id */ }
  memo = fresh()
  try { globalThis.localStorage?.setItem(KEY, memo) } catch { /* see above */ }
  return memo
}
