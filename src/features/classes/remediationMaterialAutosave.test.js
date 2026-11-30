import { describe, expect, it } from 'vitest'
import { enqueueRemediationMaterialSave } from './remediationMaterialAutosave'

const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('private material autosave queue', () => {
  it('serializes overlapping saves so the newest edit is the last write', async () => {
    const queue = { current: Promise.resolve() }
    const lastSaved = { current: 'initial' }
    const firstWrite = deferred()
    const writes = []
    const save = async (value) => {
      writes.push(value)
      if (value === 'older') await firstWrite.promise
    }

    const older = enqueueRemediationMaterialSave(queue, 'older', 'sig-older', lastSaved, save)
    const newer = enqueueRemediationMaterialSave(queue, 'newer', 'sig-newer', lastSaved, save)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(writes).toEqual(['older'])
    firstWrite.resolve()
    await Promise.all([older, newer])

    expect(writes).toEqual(['older', 'newer'])
    expect(lastSaved.current).toBe('sig-newer')
  })

  it('continues queued saves after a failed write and skips already saved content', async () => {
    const queue = { current: Promise.resolve() }
    const lastSaved = { current: 'initial' }
    const writes = []
    const failed = enqueueRemediationMaterialSave(queue, 'bad', 'sig-bad', lastSaved, async (value) => {
      writes.push(value)
      throw new Error('write failed')
    })
    const recovered = enqueueRemediationMaterialSave(queue, 'good', 'sig-good', lastSaved, async (value) => writes.push(value))

    await expect(failed).rejects.toThrow('write failed')
    await recovered
    await enqueueRemediationMaterialSave(queue, 'good', 'sig-good', lastSaved, async (value) => writes.push(value))

    expect(writes).toEqual(['bad', 'good'])
    expect(lastSaved.current).toBe('sig-good')
  })
})
