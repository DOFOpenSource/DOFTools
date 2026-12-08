import { describe, expect, it } from 'vitest'
import { parseMidi, writeMidi, type MidiTextEvent } from 'midi-file'
import { normalizeVsqPitch } from './vocal-project-vsq'

function vsq(...parts: string[]) {
  const events = parts.map((text, index): MidiTextEvent => ({
    type: 'text',
    deltaTime: 0,
    text: `DM:${String(index).padStart(4, '0')}:${text}`,
  }))
  return Uint8Array.from(
    writeMidi({
      header: { format: 1, numTracks: 1, ticksPerBeat: 480 },
      tracks: [[...events, { type: 'endOfTrack', deltaTime: 0 }]],
    }),
  )
}

describe('normalizeVsqPitch', () => {
  it('keeps the last value in each pitch section without changing lyric bytes', () => {
    const lyrics = '[h#0001]\r\nL0="\x82\xa0","a"\r\n'
    const original = vsq(
      lyrics + '[PitchBendBP',
      'List]\r\n172',
      '03=-12\r\n17204=9\r\n17203=4\r\n[PitchBendSensBPList]\n17203=2\n17203=5\n',
      '[EventList]\n17203=ID#0001\n17203=ID#0002',
    )
    const repaired = parseMidi(normalizeVsqPitch(original))
    const text = repaired.tracks[0]
      .filter((event) => event.type === 'text')
      .map((event) => event.text)
    expect(text[0]).toBe('DM:0000:' + lyrics + '[PitchBendBP')
    expect(text.map((chunk) => chunk.slice(8)).join('')).toBe(
      lyrics +
        '[PitchBendBPList]\r\n17204=9\r\n17203=4\r\n[PitchBendSensBPList]\n17203=5\n' +
        '[EventList]\n17203=ID#0001\n17203=ID#0002',
    )
  })

  it('does not rewrite a project with no duplicate pitch ticks', () => {
    const original = vsq('[PitchBendBPList]\n17203=12\n[PitchBendSensBPList]\n17203=4')
    expect(normalizeVsqPitch(original)).toBe(original)
  })
})
