import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  Output,
  Mp4OutputFormat,
  WebMOutputFormat,
  WavOutputFormat,
  OggOutputFormat,
  Mp3OutputFormat,
  FlacOutputFormat,
} from 'mediabunny'
import { bilingual as b, LocalizedError } from '../../lib/locale'
import type { ToolValues } from '../registry'
import { bytesBlob, finished, outputName } from './shared'
import {
  openSoftwareFile,
  probeSoftwareMedia,
  softwareAudioArgs,
  softwareOutput,
  softwareTrack,
  softwareVideoArgs,
  trackDuration,
  videoSize,
} from './software-media'

const status = (zh: string, en: string) => self.postMessage({ type: 'status', value: b(zh, en) })
const progress = (value: number) => self.postMessage({ type: 'progress', value })
const mimeTypes = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
} as const

function checkStart(start: number, duration?: number) {
  if (!Number.isFinite(start) || start < 0 || (duration !== undefined && start >= duration))
    throw new LocalizedError(
      '开始时间必须小于音轨时长。',
      'The start time must be before the end of the audio track.',
    )
}

async function convertInBrowser(file: File, values: ToolValues) {
  const isVideo = values.mode === 'video'
  const target = new BufferTarget()
  const format =
    values.format === 'webm'
      ? new WebMOutputFormat()
      : values.format === 'mp3'
        ? new Mp3OutputFormat()
        : values.format === 'flac'
          ? new FlacOutputFormat()
          : values.format === 'wav'
            ? new WavOutputFormat()
            : values.format === 'ogg'
              ? new OggOutputFormat()
              : new Mp4OutputFormat({ fastStart: 'in-memory' })
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    if (values.format === 'mp3') (await import('@mediabunny/mp3-encoder')).registerMp3Encoder()
    if (values.format === 'flac') (await import('@mediabunny/flac-encoder')).registerFlacEncoder()
    const audioTrack = await input.getPrimaryAudioTrack()
    const videoTrack = isVideo ? await input.getPrimaryVideoTrack() : null
    if (isVideo ? !videoTrack : !audioTrack) throw new Error('Missing primary media track')
    const trim = values.mode === 'extract'
    const duration = trim ? await audioTrack!.computeDuration() : undefined
    const start = trim ? Number(values.start ?? 0) : 0
    checkStart(start, duration)
    const maximum = values.resolution !== 'original' ? Number(values.resolution) : 0
    const naturalHeight = videoTrack ? await videoTrack.getDisplayHeight() : 0
    const naturalWidth = videoTrack ? await videoTrack.getDisplayWidth() : 0
    const ratio = maximum ? Math.min(1, maximum / Math.min(naturalWidth, naturalHeight)) : 1
    const conversion = await Conversion.init({
      input,
      output: new Output({ format, target }),
      tracks: isVideo ? 'primary' : 'all',
      showWarnings: false,
      video: isVideo
        ? {
            codec: values.format === 'webm' ? 'vp9' : 'avc',
            ...(ratio < 1 && {
              width: Math.max(2, Math.round((naturalWidth * ratio) / 2) * 2),
              height: Math.max(2, Math.round((naturalHeight * ratio) / 2) * 2),
            }),
          }
        : { discard: true },
      audio: (track) => ({
        discard: track !== audioTrack,
        codec:
          values.format === 'wav'
            ? 'pcm-s16'
            : values.format === 'mp3'
              ? 'mp3'
              : values.format === 'flac'
                ? 'flac'
                : ['ogg', 'webm'].includes(String(values.format))
                  ? 'opus'
                  : 'aac',
        ...(values.format !== 'wav' && { bitrate: Number(values.bitrate ?? 192) * 1000 }),
      }),
      ...(trim && {
        trim: {
          start,
          ...(Number(values.duration) > 0 && {
            end: Math.min(duration ?? Infinity, start + Number(values.duration)),
          }),
        },
      }),
    })
    if (
      !conversion.isValid ||
      (isVideo && !conversion.utilizedTracks.includes(videoTrack!)) ||
      (audioTrack && !conversion.utilizedTracks.includes(audioTrack))
    ) {
      await conversion.cancel()
      throw new Error('Browser codec could not convert all requested tracks')
    }
    conversion.onProgress = (value) => progress(Math.min(0.99, value))
    await conversion.execute()
    if (!target.buffer?.byteLength) throw new Error('Empty browser conversion output')
    return target.buffer
  } finally {
    input.dispose()
  }
}

async function convertInSoftware(file: File, values: ToolValues, format: string) {
  status('正在使用本地软件编解码器…', 'Using the local software codec…')
  const { core, path, close } = await openSoftwareFile(file)
  try {
    const info = probeSoftwareMedia(core, path)
    const audio = softwareTrack(info, 'audio')
    const isVideo = values.mode === 'video'
    const video = isVideo ? softwareTrack(info, 'video') : undefined
    if (isVideo && !video)
      throw new LocalizedError('文件中没有视频轨道。', 'The file has no video track.')
    if (!isVideo && !audio)
      throw new LocalizedError('文件中没有音频轨道。', 'The file has no audio track.')

    const start = values.mode === 'extract' ? Number(values.start ?? 0) : 0
    const limit = values.mode === 'extract' ? Number(values.duration ?? 0) : 0
    const duration = trackDuration(info, video ?? audio)
    checkStart(start, duration)
    const args = [...(start > 0 ? ['-ss', String(start)] : []), '-i', path]
    if (video) {
      const { width, height } = videoSize(video)
      const max = values.resolution === 'original' ? 0 : Number(values.resolution)
      const scale = max > 0 ? Math.min(1, max / Math.min(width, height)) : 1
      const w = Math.max(2, Math.round((width * scale) / 2) * 2)
      const h = Math.max(2, Math.round((height * scale) / 2) * 2)
      args.push('-map', `0:${video.index}`, '-vf', `scale=${w}:${h},setsar=1`)
      args.push(...softwareVideoArgs(format))
    } else args.push('-vn')
    if (audio)
      args.push(
        '-map',
        `0:${audio.index}`,
        ...softwareAudioArgs(format, Number(values.bitrate ?? 192) * 1000, audio.channels),
      )
    else args.push('-an')
    if (limit > 0) args.push('-t', String(limit))
    if (format === 'm4a') args.push('-movflags', '+faststart')
    const total = duration === undefined ? limit : Math.min(duration - start, limit || Infinity)
    return softwareOutput(core, `output.${format}`, args, (seconds) => {
      if (total > 0) progress(Math.max(0, Math.min(0.99, seconds / total)))
    })
  } finally {
    close()
  }
}

self.onmessage = async ({ data }: MessageEvent<{ values: ToolValues }>) => {
  const { values } = data
  const file = (values.files as File[])[0]
  const format = String(values.format)
  const mime = mimeTypes[format as keyof typeof mimeTypes]
  try {
    if (!mime) throw new LocalizedError('请选择有效的输出格式。', 'Choose a valid output format.')
    status('正在读取音视频与检查编码支持…', 'Reading media and checking codec support…')
    let blob: Blob
    try {
      blob = new Blob([await convertInBrowser(file, values)], { type: mime })
    } catch {
      blob = bytesBlob(await convertInSoftware(file, values, format), mime)
    }
    progress(1)
    self.postMessage({
      type: 'result',
      value: finished([{ name: outputName(file.name, format), blob }]),
    })
  } catch (error) {
    self.postMessage({
      type: 'error',
      value:
        error instanceof LocalizedError
          ? error.messages
          : b(
              '音视频处理失败，请检查文件或减少输入大小后重试。',
              'Media processing failed. Check the file or retry with a smaller input.',
            ),
    })
  }
}
