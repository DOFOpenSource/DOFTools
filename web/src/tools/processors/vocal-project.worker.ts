import {
  BlobReader,
  BlobWriter,
  TextReader,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipWriter,
} from '@zip.js/zip.js'
import {
  bilingual as b,
  errorMessage,
  localize,
  LocalizedError,
  type LocalizedText,
} from '../../lib/locale'
import type { ToolResult, ToolValues } from '../registry'
import {
  vocalProjectReaders,
  vocalProjectWriters,
  type VocalProjectTarget,
} from '../vocal-project-formats'
import {
  countVprBacking,
  readMobileBacking,
  verifyVprBacking,
  writeMobileBacking,
  type MobileBacking,
} from './vocal-project-backing'
import { loadVocalProjectEngine } from './vocal-project-engine'
import { normalizeVsqPitch } from './vocal-project-vsq'
import type { ProcessorMessage } from './worker-client'

type Engine = Awaited<ReturnType<typeof loadVocalProjectEngine>>
type Track = { Type: 'Singing'; NoteList: { KeyNumber: number; Lyric: string }[] }
type Project = { TrackList: Track[] }
type OutputFiles = NonNullable<ToolResult['files']>
type Backing =
  | { kind: 'vpr'; bytes: Uint8Array<ArrayBuffer>; count: number }
  | { kind: 'mobile'; clips: MobileBacking[]; count: number }

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const utf8 = new TextDecoder('utf-8', { fatal: true })
const post = (value: ProcessorMessage) => self.postMessage(value)
const progress = (value: number) => post({ type: 'progress', value })
const status = (zh: string, en: string) => post({ type: 'status', value: b(zh, en) })
const matchesSignature = (bytes: Uint8Array, signature?: string) =>
  !signature || [...signature].every((character, i) => character.charCodeAt(0) === bytes[i])
const label = ({ extensions: [ext], software }: VocalProjectTarget) => `.${ext} · ${software}`

function inputOptions(plugin: string, bytes: Uint8Array) {
  const options = { import_instrumental_track: false, extract_audio: false }
  if (plugin === 'vsq') return { ...options, breath: 'keep' }
  if (plugin === 'mid') return { ...options, multi_channel: 'split' }
  if (plugin === 'ust') {
    try {
      utf8.decode(bytes)
      return { ...options, encoding: 'UTF-8' }
    } catch {
      return { ...options, encoding: 'SHIFT_JIS' }
    }
  }
  return options
}

function readProject(engine: Engine, bytes: Uint8Array, plugin: string) {
  const source = engine.convert(bytes, plugin, 'json', inputOptions(plugin, bytes))
  const project = JSON.parse(decoder.decode(source.bytes)) as Project
  project.TrackList = project.TrackList.filter(
    (track) => track.Type === 'Singing' && track.NoteList.length > 0,
  )
  if (!project.TrackList.length)
    throw new LocalizedError(
      '工程中没有可转换的歌唱音符。',
      'No convertible singing notes were found.',
    )
  return { project, warnings: source.warnings }
}

function trackSignatures(tracks: Track[], compareLyrics = false) {
  return tracks
    .map((track) => {
      const noteCounts = new Map<string, number>()
      for (const { KeyNumber, Lyric } of track.NoteList) {
        const key = compareLyrics ? JSON.stringify([KeyNumber, Lyric]) : String(KeyNumber)
        noteCounts.set(key, (noteCounts.get(key) ?? 0) + 1)
      }
      return JSON.stringify([...noteCounts].sort(([a], [b]) => (a === b ? 0 : a < b ? -1 : 1)))
    })
    .sort()
}

function sameNotes(expected: Track[], actual: Track[], compareLyrics?: true) {
  if (expected.length !== actual.length) return false
  const signatures = trackSignatures(actual, compareLyrics)
  return trackSignatures(expected, compareLyrics).every(
    (signature, index) => signature === signatures[index],
  )
}

function safeStem(name: string) {
  const stem =
    [...name.slice(0, name.lastIndexOf('.')).replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')]
      .slice(0, 56)
      .join('')
      .replace(/^[. ]+|[. ]+$/g, '') || 'project'
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ? `_${stem}` : stem
}

const musicXmlMime = 'application/vnd.recordare.musicxml+xml'
const mxlMime = 'application/vnd.recordare.musicxml'
async function packMxl(score: Uint8Array) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false,
    extendedTimestamp: false,
  })
  await zip.add('mimetype', new TextReader(mxlMime), { level: 0, dataDescriptor: false })
  await zip.add(
    'META-INF/container.xml',
    new TextReader(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        `<container><rootfiles><rootfile full-path="score.musicxml" media-type="${musicXmlMime}"/></rootfiles></container>`,
    ),
  )
  await zip.add('score.musicxml', new Uint8ArrayReader(score))
  return zip.close()
}

function notesMismatch() {
  return new LocalizedError(
    '回读产物时发现歌唱轨或音符无法完整保留，未输出此格式。',
    'Readback showed that singing tracks or notes were not preserved. No file was produced for this format.',
  )
}

async function writeTarget(
  engine: Engine,
  project: Project,
  normalized: Uint8Array,
  format: VocalProjectTarget,
  stem: string,
  backing?: Backing,
) {
  const {
    writer,
    reader,
    extensions: [ext],
  } = format
  const name = `${stem}.${ext}`
  if (format.id === 'vpr' && backing?.kind === 'vpr') {
    if (backing.count) await verifyVprBacking(backing.bytes)
    return {
      file: { name, blob: new Blob([backing.bytes], { type: 'application/octet-stream' }) },
      warnings: [],
    }
  }
  const tracks = project.TrackList
  const attempt = engine.convert(normalized, 'json', reader.plugin, {}, writer.options)
  let bytes = attempt.bytes
  if (ext === 'mxl') bytes = await packMxl(bytes)
  if (ext === 'vsq') bytes = normalizeVsqPitch(bytes)
  if (format.id === 'vpr' && backing?.kind === 'mobile' && backing.count)
    bytes = await writeMobileBacking(bytes, backing.clips)
  if (!bytes.length || !matchesSignature(bytes, reader.signature)) throw notesMismatch()
  const recovered = readProject(engine, bytes, reader.plugin).project.TrackList
  if (!sameNotes(tracks, recovered)) throw notesMismatch()
  if (ext === 'vsq' && !sameNotes(tracks, recovered, true))
    throw new LocalizedError(
      'VSQ 回读的歌词与原工程不一致，可能超出 Shift_JIS 字符集；未输出。',
      'VSQ lyrics changed on readback, possibly because they are outside Shift_JIS. No file was produced.',
    )
  const type =
    ext === 'mxl'
      ? mxlMime
      : ext === 'musicxml'
        ? musicXmlMime
        : ext === 'mid'
          ? 'audio/midi'
          : 'application/octet-stream'
  return { file: { name, blob: new Blob([bytes], { type }) }, warnings: attempt.warnings }
}

function warningDetails(scope: string, warnings: string[]) {
  const unique = warnings
    .slice(0, 4)
    .map((warning) => b(`${scope}：${warning.slice(0, 300)}`, `${scope}: ${warning.slice(0, 300)}`))
  if (warnings.length > unique.length) {
    const more = warnings.length - unique.length
    unique.push(b(`${scope}：另有 ${more} 条引擎警告。`, `${scope}: ${more} more engine warnings.`))
  }
  return unique
}

async function convert(values: ToolValues): Promise<ToolResult> {
  const [file] = values.files as File[]
  const extension = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase()
  const bytes = new Uint8Array(await file.arrayBuffer())
  const source = vocalProjectReaders.find(
    (format) =>
      extension &&
      format.extensions.includes(extension) &&
      matchesSignature(bytes, format.reader.signature),
  )
  if (!source)
    throw new LocalizedError(
      '无法识别工程内容。请检查文件的真实格式；歌唱工程 VPR 不是酷狗 VPR。',
      'Unrecognized project contents. Check the file format; VOCALOID VPR is not Kugou VPR.',
    )
  const all = values.format === 'all'
  const formats = all
    ? vocalProjectWriters
    : vocalProjectWriters.filter(({ id }) => id === values.format)
  if (!formats.length)
    throw new LocalizedError('不支持该输出格式。', 'This output format is unsupported.')

  status('正在加载本地转换引擎…', 'Loading the local conversion engine…')
  const engine = await loadVocalProjectEngine()
  status('正在读取工程…', 'Reading the project…')
  let backing: Backing | undefined
  if (source.id === 'vpr') backing = { kind: 'vpr', bytes, count: await countVprBacking(bytes) }
  else if (source.id === 'tsmsln') {
    const clips = readMobileBacking(bytes)
    backing = { kind: 'mobile', clips, count: clips.length }
  }
  const { project, warnings } = readProject(engine, bytes, source.reader.plugin)
  const normalized = encoder.encode(JSON.stringify(project))
  progress(0.12)

  const stem = safeStem(file.name)
  const files: OutputFiles = []
  const failures: LocalizedText[] = []
  const details = warningDetails(source.software, warnings)
  let succeeded = 0
  for (const [index, format] of formats.entries()) {
    const name = label(format)
    status(`正在输出 ${name}…`, `Writing ${name}…`)
    try {
      const output = await writeTarget(engine, project, normalized, format, stem, backing)
      files.push(output.file)
      details.push(...warningDetails(name, output.warnings))
      if (backing?.count)
        details.push(
          format.id === 'vpr'
            ? b(`${name}：保留了 ${backing.count} 段内嵌伴奏。`, `${name}: kept ${backing.count} embedded audio clip(s).`)
            : b(`${name}：不支持内嵌伴奏，未包含伴奏。`, `${name}: embedded backing audio is not supported and was omitted.`),
        )
      succeeded++
    } catch (error) {
      const text = errorMessage(error)
      failures.push(b(`${name}：${localize('zh-CN', text)}`, `${name}: ${localize('en', text)}`))
    }
    progress(0.12 + (0.78 * (index + 1)) / formats.length)
  }
  if (!succeeded)
    throw new LocalizedError(
      failures.map((item) => item['zh-CN']).join('\n'),
      failures.map((item) => item.en).join('\n'),
    )
  if (!all) {
    progress(1)
    return {
      summary: b(`已输出 ${files.length} 个文件。`, `Produced ${files.length} file(s).`),
      files,
      details,
    }
  }

  status('正在打包 ZIP…', 'Packing ZIP…')
  const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  for (const { name, blob } of files) await zip.add(name, new BlobReader(blob))
  const blob = await zip.close()
  progress(1)
  const failed = failures.length
  return {
    summary: b(
      `已打包 ${succeeded} 种格式，共 ${files.length} 个文件。${failed ? `另有 ${failed} 种未输出。` : ''}`,
      `Packed ${succeeded} format(s), ${files.length} file(s).${failed ? ` No files were produced for ${failed} format(s).` : ''}`,
    ),
    files: [{ name: `${stem}-formats.zip`, blob }],
    details: [...failures, ...details],
  }
}

self.onmessage = async ({ data }: MessageEvent<{ values: ToolValues }>) => {
  try {
    post({ type: 'result', value: await convert(data.values) })
  } catch (error) {
    const text = errorMessage(error)
    post({ type: 'error', value: typeof text === 'string' ? b(text, text) : text })
  }
}
