import {
  TextReader,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
  type FileEntry,
} from '@zip.js/zip.js'
import { LocalizedError } from '../../lib/locale'
import { getFFmpegCore } from './ffmpeg'
import { probeSoftwareMedia, removeSoftwareFiles, softwareOutput, softwareTrack, trackDuration } from './software-media'

type Bytes = Uint8Array<ArrayBuffer>
type VprTempo = { pos: number; value: number }
export type MobileBacking = { field: Bytes; startMs: number; mute: boolean }

const sequencePath = 'Project/sequence.json'
const audioFolder = 'Project/Audio/'
const archiveLimit = 128 * 1024 * 1024
const decoder = new TextDecoder()

type VprTrack = {
  type?: number
  parts?: { pos: number; wav?: { name: string } }[]
}
type VprSequence = {
  tracks: VprTrack[]
  masterTrack?: { loop?: { end?: number }; tempo?: { events?: VprTempo[] } }
}

function invalidBacking() {
  return new LocalizedError(
    '内嵌伴奏缺失、损坏或无法在目标格式中完整保留，未输出此格式。',
    'Embedded backing audio is missing, damaged or cannot be written intact. No file was produced for this format.',
  )
}

async function withVpr<R>(
  bytes: Bytes,
  use: (sequence: VprSequence, entries: ReadonlyMap<string, FileEntry>) => Promise<R> | R,
) {
  const zip = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false })
  try {
    const entries = new Map<string, FileEntry>()
    let expanded = 0
    let count = 0
    for await (const entry of zip.getEntriesGenerator()) {
      expanded += entry.uncompressedSize
      if (++count > 4096 || expanded > archiveLimit)
        throw new LocalizedError(
          'VPR 展开后超过 128 MiB 或包含太多文件。',
          'The VPR expands beyond 128 MiB or contains too many entries.',
        )
      if (!entry.directory) {
        if (entries.has(entry.filename)) throw invalidBacking()
        entries.set(entry.filename, entry)
      }
    }
    const entry = entries.get(sequencePath)
    if (!entry || entry.uncompressedSize > 32 * 1024 * 1024)
      throw new LocalizedError('VPR 的音序文件缺失或过大。', 'The VPR sequence is missing or too large.')
    const sequence = JSON.parse(decoder.decode(await readEntry(entry))) as VprSequence
    if (!Array.isArray(sequence.tracks)) throw invalidBacking()
    return await use(sequence, entries)
  } finally {
    await zip.close()
  }
}

function readEntry(entry: FileEntry) {
  return entry.getData(new Uint8ArrayWriter(), { checkSignature: true })
}

function vprParts(sequence: VprSequence) {
  return sequence.tracks
    .filter((track) => track.type === 1)
    .flatMap((track) => track.parts ?? [])
    .filter((part) => part.wav != null)
}

export function countVprBacking(bytes: Bytes) {
  return withVpr(bytes, (sequence) => vprParts(sequence).length)
}

export function verifyVprBacking(
  bytes: Bytes,
  expected?: ReadonlyMap<string, { bytes: Bytes; pos: number }>,
) {
  return withVpr(bytes, async (sequence, entries) => {
    const parts = vprParts(sequence)
    if (expected && expected.size !== parts.length) throw invalidBacking()
    const checked = new Set<string>()
    for (const { wav, pos } of parts) {
      if (typeof wav?.name !== 'string' || !wav.name) throw invalidBacking()
      const original = expected?.get(wav.name)
      if (expected && (!original || checked.has(wav.name) || pos !== original.pos))
        throw invalidBacking()
      if (checked.has(wav.name)) continue
      checked.add(wav.name)
      const entry = entries.get(`${audioFolder}${wav.name}`)
      if (!entry) throw invalidBacking()
      const data = await readEntry(entry)
      if (!data.length || (original && !sameBytes(original.bytes, data))) throw invalidBacking()
    }
  })
}

function sameBytes(a: Bytes, b: Bytes) {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

// Read only the top-level MobileAudio nodes of the JUCE ValueTree.
export function readMobileBacking(bytes: Bytes): MobileBacking[] {
  let cursor = 0
  const take = (length: number) => {
    if (cursor + length > bytes.length) throw invalidBacking()
    const part = bytes.subarray(cursor, cursor + length)
    cursor += length
    return part
  }
  const number = () => {
    const width = take(1)[0]
    if (width > 4) throw invalidBacking()
    return take(width).reduce((sum, byte, index) => sum + byte * 256 ** index, 0)
  }
  const name = () => {
    const end = bytes.indexOf(0, cursor)
    if (end < 0 || end - cursor > 256) throw invalidBacking()
    return take(end - cursor + 1).subarray(0, -1)
  }
  const result: MobileBacking[] = []
  const node = (depth: number) => {
    if (depth > 128) throw invalidBacking()
    const tag = decoder.decode(name())
    if (depth === 0 && tag !== 'MobileSongEditor') throw invalidBacking()
    const audio = depth === 1 && tag === 'MobileAudio'
    let field: Bytes | undefined
    let startMs = 0
    let mute = false
    const attrs = number()
    for (let index = 0; index < attrs; index++) {
      const key = name()
      const value = take(number())
      if (!audio || !value.length) continue
      switch (decoder.decode(key)) {
        case 'ModileAudioData':
          if (value[0] === 5 && value.at(-1) === 0) field = value.subarray(1, -1)
          break
        case 'ModileOffset': {
          const view = new DataView(value.buffer, value.byteOffset, value.byteLength)
          if (value[0] === 4 && value.length === 9) startMs = view.getFloat64(1, true)
          if (value[0] === 1 && value.length === 5) startMs = view.getInt32(1, true)
          if (value[0] === 6 && value.length === 9) startMs = Number(view.getBigInt64(1, true))
          break
        }
        case 'MobileMute':
          mute = value[0] === 2
      }
    }
    if (audio) {
      if (!field || !Number.isFinite(startMs) || result.length >= 256) throw invalidBacking()
      result.push({ field, startMs, mute })
    }
    const children = number()
    for (let index = 0; index < children; index++) node(depth + 1)
  }
  node(0)
  return result
}

const audioAlphabet = '.ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+'
const audioDigits = new Map([...audioAlphabet].map((letter, index) => [letter.charCodeAt(0), index]))

function unpackFlac(field: Bytes) {
  const dot = field.indexOf(46)
  if (dot < 1 || dot > 8) throw invalidBacking()
  const sizeText = decoder.decode(field.subarray(0, dot))
  const size = Number(sizeText)
  const body = field.subarray(dot + 1)
  if (!/^\d+$/.test(sizeText) || size < 4 || body.length !== Math.ceil((size * 8) / 6))
    throw invalidBacking()
  const bytes = new Uint8Array(size)
  let packed = 0
  let bits = 0
  let offset = 0
  for (const code of body) {
    const digit = audioDigits.get(code)
    if (digit === undefined) throw invalidBacking()
    // The VoiSona Mobile FLAC representation packs the least significant bits first.
    packed |= digit << bits
    bits += 6
    if (bits >= 8) {
      bytes[offset++] = packed & 255
      packed >>>= 8
      bits -= 8
    }
  }
  if (packed || decoder.decode(bytes.subarray(0, 4)) !== 'fLaC') throw invalidBacking()
  return bytes
}

const vprRate = 44100

function wavDuration(bytes: Bytes, channels: number) {
  const name = (offset: number) => decoder.decode(bytes.subarray(offset, offset + 4))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 12 || name(0) !== 'RIFF' || name(8) !== 'WAVE') throw invalidBacking()
  let pcm = false
  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const length = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + length > bytes.length) break
    if (name(offset) === 'fmt ' && length >= 16)
      pcm =
        view.getUint16(start, true) === 1 &&
        view.getUint16(start + 2, true) === channels &&
        view.getUint32(start + 4, true) === vprRate &&
        view.getUint16(start + 14, true) === 16
    if (name(offset) === 'data' && pcm && length > 0 && length % (2 * channels) === 0)
      return length / (vprRate * channels * 2)
    offset = start + length + (length % 2)
  }
  throw invalidBacking()
}

async function wavFromFlac(flac: Bytes, budget: number) {
  const core = await getFFmpegCore()
  const input = 'backing.flac'
  core.FS.writeFile(input, flac)
  try {
    const info = probeSoftwareMedia(core, input)
    const track = softwareTrack(info, 'audio')
    const length = trackDuration(info, track)
    const channels = track?.channels
    if (!length || (channels !== 1 && channels !== 2)) throw invalidBacking()
    if (Math.ceil(length * vprRate) * channels * 2 + 4096 > budget)
      throw new LocalizedError(
        '伴奏转为 VPR 所需的 WAV 后超过可处理大小。',
        'The backing audio is too large after conversion to the WAV required by VPR.',
      )
    const output = softwareOutput(core, 'backing.wav', [
      '-xerror', '-f', 'flac', '-i', input, '-map', '0:a:0', '-c:a', 'pcm_s16le',
      '-ar', String(vprRate), '-ac', String(channels), '-fs', String(budget), '-f', 'wav',
    ])
    const bytes = new Uint8Array(output)
    const duration = wavDuration(bytes, channels)
    if (bytes.byteLength > budget || Math.abs(duration - length) > 0.01) throw invalidBacking()
    return { bytes, duration }
  } finally {
    removeSoftwareFiles(core, input)
  }
}

function ticksAt(tempos: readonly VprTempo[], seconds: number) {
  let elapsed = 0
  let start = 0
  // VPR stores hundredths of BPM and uses 480 ticks per beat.
  const ticksPerSecond = (tempo: number) => (tempo / 100) * 8
  let rate = ticksPerSecond(tempos[0]?.value ?? 12000)
  for (const { pos, value } of tempos) {
    if (!(value > 0 && Number.isFinite(value)) || !Number.isSafeInteger(pos) || pos < start)
      throw invalidBacking()
    const next = elapsed + (pos - start) / rate
    if (next > seconds) break
    elapsed = next
    start = pos
    rate = ticksPerSecond(value)
  }
  const tick = Math.round(start + (seconds - elapsed) * rate)
  if (!Number.isSafeInteger(tick)) throw invalidBacking()
  return tick
}

export async function writeMobileBacking(base: Bytes, clips: MobileBacking[]) {
  const sequence = await withVpr(base, (sequence) => sequence)
  const tempos = sequence.masterTrack?.tempo?.events ?? []
  const assets = new Map<string, { bytes: Bytes; pos: number }>()
  const automation = { isFolded: true, height: 0, events: [] }
  let remaining = archiveLimit - base.byteLength - clips.length * 4096
  for (const [index, clip] of clips.entries()) {
    const { bytes, duration } = await wavFromFlac(unpackFlac(clip.field), remaining)
    const name = `backing-${index + 1}.wav`
    const start = clip.startMs / 1000
    const pos = ticksAt(tempos, start)
    const end = ticksAt(tempos, start + duration)
    if (end <= pos) throw invalidBacking()
    assets.set(name, { bytes, pos })
    remaining -= bytes.byteLength
    const track = {
      type: 1,
      name: `Audio ${index + 1}`,
      isFolded: true,
      busNo: 0,
      color: 0,
      height: 0,
      isMuted: clip.mute,
      isSoloMode: false,
      audioEffects: [],
      panpot: automation,
      volume: automation,
      parts: [{
        name,
        pos,
        region: { isEnabled: true, begin: 0, end },
        wav: { name, originalName: name },
        audioEffects: [],
      }],
    }
    sequence.tracks.push(track)
    const loop = sequence.masterTrack?.loop
    if (loop) loop.end = Math.max(loop.end ?? 0, end)
  }
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, extendedTimestamp: false })
  await zip.add(sequencePath, new TextReader(JSON.stringify(sequence)))
  for (const [name, { bytes }] of assets)
    await zip.add(`${audioFolder}${name}`, new Uint8ArrayReader(bytes))
  const output = await zip.close()
  await verifyVprBacking(output, assets)
  return output
}
