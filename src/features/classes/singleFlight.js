/** Share one in-flight operation for a key and allow a later retry after it settles. */
export function runSingleFlight(inFlight, key, action) {
  const existing = inFlight.current.get(key)
  if (existing) return existing

  const task = Promise.resolve().then(action).finally(() => {
    if (inFlight.current.get(key) === task) inFlight.current.delete(key)
  })
  inFlight.current.set(key, task)
  return task
}
