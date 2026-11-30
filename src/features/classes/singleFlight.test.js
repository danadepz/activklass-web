import { describe, expect, it, vi } from 'vitest'
import { runSingleFlight } from './singleFlight'

describe('runSingleFlight', () => {
  it('persists a duplicate Apply only once, keeps the old association until success, and permits a later retry', async () => {
    const inFlight = { current: new Map() }
    let release
    const pending = new Promise((resolve) => { release = resolve })
    const appliedAssociation = { id: 'existing-assessment' }
    const apply = vi.fn(async () => {
      const result = await pending
      appliedAssociation.id = result.id
      return result
    })

    const first = runSingleFlight(inFlight, 'plan-1:guided_practice', apply)
    const duplicate = runSingleFlight(inFlight, 'plan-1:guided_practice', apply)
    expect(first).toBe(duplicate)
    await Promise.resolve()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(appliedAssociation.id).toBe('existing-assessment')

    release({ id: 'draft-1' })
    await expect(first).resolves.toEqual({ id: 'draft-1' })
    expect(appliedAssociation.id).toBe('draft-1')
    await runSingleFlight(inFlight, 'plan-1:guided_practice', apply)
    expect(apply).toHaveBeenCalledTimes(2)
  })
})
