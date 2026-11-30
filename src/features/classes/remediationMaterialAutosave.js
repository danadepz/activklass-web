/** Queue private material writes so a slower older request cannot overwrite newer edits. */
export function enqueueRemediationMaterialSave(queueRef, payload, signature, lastSavedRef, save) {
  const task = queueRef.current.catch(() => {}).then(async () => {
    if (signature === lastSavedRef.current) return
    await save(payload)
    lastSavedRef.current = signature
  })
  queueRef.current = task
  return task
}
