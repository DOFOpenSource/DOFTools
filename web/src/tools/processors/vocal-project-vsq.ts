import { parseMidi, writeMidi } from 'midi-file'

type TextRange = { start: number; end: number }

function duplicatePitchRows(payload: string) {
  const discarded: TextRange[] = []
  const positions = new Map<string, TextRange>()
  let pitchSection = false
  for (const { 0: row, index: start } of payload.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    const line = row.trim()
    if (line.startsWith('[')) {
      pitchSection = /^\[PitchBend(?:Sens)?BPList\]$/.test(line)
      positions.clear()
      continue
    }
    if (!pitchSection) continue
    const tick = /^(-?\d+)\s*=\s*-?\d+$/.exec(line)?.[1]
    if (tick === undefined) continue
    const prior = positions.get(tick)
    if (prior) discarded.push(prior)
    positions.set(tick, { start, end: start + row.length })
  }
  return discarded.sort((a, b) => a.start - b.start)
}

export function normalizeVsqPitch(bytes: Uint8Array<ArrayBuffer>) {
  const midi = parseMidi(bytes)
  let changed = false

  for (const track of midi.tracks) {
    const chunks = track.flatMap((event) => {
      if (event.type !== 'text') return []
      const prefix = /^DM:\d+:/.exec(event.text)?.[0]
      return prefix ? [{ event, prefix, data: event.text.slice(prefix.length) }] : []
    })
    const discarded = duplicatePitchRows(chunks.map(({ data }) => data).join(''))
    if (!discarded.length) continue

    // MIDI text is byte-valued. Keep the original chunk boundaries for Shift_JIS.
    let offset = 0
    let next = 0
    for (const { event, prefix, data } of chunks) {
      const end = offset + data.length
      let cursor = offset
      let kept = ''
      while (next < discarded.length && discarded[next].start < end) {
        const range = discarded[next]
        if (cursor < range.start) kept += data.slice(cursor - offset, range.start - offset)
        cursor = range.end
        if (range.end > end) break
        next++
      }
      event.text = prefix + kept + data.slice(cursor - offset)
      offset = end
    }
    changed = true
  }

  return changed ? Uint8Array.from(writeMidi(midi)) : bytes
}
