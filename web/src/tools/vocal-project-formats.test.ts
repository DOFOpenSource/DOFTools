import { describe, expect, it } from 'vitest'
import {
  vocalProjectAccept,
  vocalProjectTargetOptions,
  vocalProjectWriters,
} from './vocal-project-formats'

describe('vocal project formats', () => {
  it('accepts single-track formats without offering them as targets or ZIP members', () => {
    const inputs = vocalProjectAccept.split(',')
    for (const id of ['ccst', 'ust', 'tsmsln', 'ds']) {
      expect(inputs).toContain(`.${id}`)
      expect(vocalProjectTargetOptions.some(({ value }) => value === id)).toBe(false)
      expect(vocalProjectWriters.some((format) => format.id === id)).toBe(false)
    }
  })
})
