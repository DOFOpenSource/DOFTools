import { LocalizedError } from '../../lib/locale'
import { getFFmpegCore, type FFmpegCore } from './ffmpeg'

type MediaTrack = {
  index: number
  codec_type: 'video' | 'audio'
  width?: number
  height?: number
  channels?: number
  duration?: string
  avg_frame_rate?: string
  sample_aspect_ratio?: string
  disposition?: { default?: number; attached_pic?: number }
  tags?: { rotate?: string }
  side_data_list?: { rotation?: number }[]
}
type MediaInfo = {
  streams: MediaTrack[]
  format?: { duration?: string }
}

export function removeSoftwareFiles(core: FFmpegCore, ...paths: string[]) {
  for (const path of paths) {
    try {
      core.FS.unlink(path)
    } catch {
      /* An unsuccessful command may not create its output. */
    }
  }
}

export async function openSoftwareFile(file: Blob, path = 'input') {
  const core = await getFFmpegCore().catch(() => {
    throw new LocalizedError(
      '本地软件编解码器没有加载成功。请连接网络，或先完整保存离线资源。',
      'The local software codec could not load. Connect to the internet or finish saving offline resources.',
    )
  })
  core.FS.writeFile(path, new Uint8Array(await file.arrayBuffer()))
  return { core, path, close: () => removeSoftwareFiles(core, path) }
}

export function probeSoftwareMedia(core: FFmpegCore, input: string): MediaInfo {
  const lines: string[] = []
  try {
    core.reset()
    core.setTimeout(30000)
    core.setLogger(({ type, message }) => {
      if (type === 'stdout') lines.push(message)
    })
    if (core.ffprobe('-v', 'error', '-show_streams', '-show_format', '-of', 'json', input) !== 0)
      throw new Error('FFprobe could not read the media')
    const probe = JSON.parse(lines.join('\n')) as MediaInfo
    if (!Array.isArray(probe.streams)) throw new Error('Missing media streams')
    return probe
  } catch {
    throw new LocalizedError(
      '本地编解码器无法读取文件。文件可能已损坏、加密或使用了未支持的容器。',
      'The local codec could not read the file. It may be damaged, encrypted or use an unsupported container.',
    )
  } finally {
    core.reset()
    core.setLogger(() => {})
  }
}

export function softwareTrack(info: MediaInfo, kind: MediaTrack['codec_type']) {
  const tracks = info.streams.filter(
    (track) => track.codec_type === kind && (kind !== 'video' || !track.disposition?.attached_pic),
  )
  return tracks.find((track) => track.disposition?.default) ?? tracks[0]
}

export function trackDuration(info: MediaInfo, track?: MediaTrack) {
  return [track?.duration, info.format?.duration]
    .map(Number)
    .find((duration) => Number.isFinite(duration) && duration > 0)
}

export function videoSize(track: MediaTrack) {
  const width = track.width ?? 0
  const height = track.height ?? 0
  if (width < 1 || height < 1 || width * height > 40_000_000)
    throw new LocalizedError(
      '视频尺寸无效或超过 4000 万像素。',
      'The video dimensions are invalid or exceed 40 megapixels.',
    )
  const [numerator, denominator] = (track.sample_aspect_ratio ?? '').split(':').map(Number)
  const displayWidth = numerator > 0 && denominator > 0 ? (width * numerator) / denominator : width
  const rotation = track.side_data_list?.find(({ rotation }) => rotation !== undefined)?.rotation
  const rotated = Math.abs(Math.round(Number(rotation ?? track.tags?.rotate ?? 0) / 90) % 2) === 1
  return rotated ? { width: height, height: displayWidth } : { width: displayWidth, height }
}

export function videoRate(track: MediaTrack) {
  const [frames, seconds] = (track.avg_frame_rate ?? '').split('/').map(Number)
  return frames > 0 && seconds > 0 ? frames / seconds : 0
}

export function softwareAudioArgs(format: string, bitrate: number, channels?: number) {
  if (format === 'wav') return ['-c:a', 'pcm_s16le']
  if (format === 'flac') return ['-c:a', 'flac']
  const opus = format === 'ogg' || format === 'webm'
  return [
    '-c:a',
    opus ? 'opus' : format === 'mp3' ? 'libmp3lame' : 'aac',
    ...(opus ? ['-strict', '-2'] : []),
    '-b:a',
    String(bitrate),
    '-ar',
    opus ? '48000' : '44100',
    '-ac',
    String(channels === 1 ? 1 : 2),
  ]
}

export function softwareVideoArgs(format: string, bitrate?: number) {
  const webm = format === 'webm'
  return [
    '-c:v',
    webm ? 'libvpx-vp9' : 'libx264',
    ...(webm ? ['-deadline', 'good', '-cpu-used', '5'] : ['-preset', 'veryfast']),
    ...(bitrate
      ? ['-b:v', String(bitrate), '-maxrate', String(bitrate), '-bufsize', String(bitrate * 2)]
      : ['-crf', webm ? '31' : '23', ...(webm ? ['-b:v', '0'] : [])]),
    '-pix_fmt',
    'yuv420p',
    ...(webm ? [] : ['-movflags', '+faststart']),
  ]
}

export function softwareImageArgs(format: string, quality: number) {
  if (format === 'jpg') return ['-c:v', 'mjpeg', '-q:v', String(Math.round(2 + (1 - quality) * 29))]
  if (format === 'webp') return ['-c:v', 'libwebp', '-quality', String(Math.round(quality * 100))]
  return ['-c:v', 'png']
}

export function softwareOutput(
  core: FFmpegCore,
  output: string,
  args: string[],
  progress: (seconds: number) => void = () => {},
) {
  try {
    core.reset()
    // The owning worker can be terminated even during a long software conversion.
    core.setTimeout(-1)
    core.setProgress(({ time }) => progress(time / 1_000_000))
    if (
      core.exec('-hide_banner', '-loglevel', 'error', ...args, '-threads', '1', '-y', output) !== 0
    )
      throw new Error('FFmpeg conversion failed')
    const data = core.FS.readFile(output)
    if (!data.byteLength) throw new Error('Empty conversion output')
    return data
  } catch {
    throw new LocalizedError(
      '软件编解码未能生成输出。请检查文件是否损坏、加密，或使用了未支持的编码。',
      'Software conversion produced no output. Check for a damaged or encrypted file, or an unsupported codec.',
    )
  } finally {
    core.reset()
    removeSoftwareFiles(core, output)
  }
}
