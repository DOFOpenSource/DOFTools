import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  Output,
  Mp4OutputFormat,
  WebMOutputFormat,
  canEncodeAudio,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny'
import { bilingual as b, LocalizedError } from '../../lib/locale'
import type { ToolValues } from '../registry'
import { compressionSummary, displayBytes, targetBytes, targetVideoBitrates } from './compression'
import { bytesBlob } from './shared'
import {
  openSoftwareFile,
  probeSoftwareMedia,
  softwareAudioArgs,
  softwareOutput,
  softwareTrack,
  softwareVideoArgs,
  trackDuration,
  videoRate,
  videoSize,
} from './software-media'

const audioRates = [
  16000, 24000, 32000, 48000, 64000, 80000, 96000, 128000, 160000, 192000, 256000, 320000,
]

async function compressInBrowser(
  input: Input,
  videoTrack: InputVideoTrack,
  audioTrack: InputAudioTrack | null,
  options: {
    webm: boolean
    width: number
    height: number
    frameRate: number
    video: number
    audio: number
  },
  onProgress: (value: number) => void,
) {
  const { webm, width, height, frameRate, video, audio } = options
  const format = webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' })
  const target = new BufferTarget()
  const conversion = await Conversion.init({
    input,
    output: new Output({ format, target }),
    tracks: 'primary',
    showWarnings: false,
    video: {
      codec: webm ? 'vp9' : 'avc',
      bitrate: video,
      width,
      height,
      fit: 'contain',
      forceTranscode: true,
      ...(frameRate > 0 && { frameRate }),
    },
    audio:
      audio > 0
        ? { codec: webm ? 'opus' : 'aac', bitrate: audio, forceTranscode: true }
        : { discard: true },
  })
  if (
    !conversion.isValid ||
    !conversion.utilizedTracks.includes(videoTrack) ||
    (audio > 0 && !conversion.utilizedTracks.includes(audioTrack!))
  ) {
    await conversion.cancel()
    throw new Error('Browser codec could not compress all requested tracks')
  }
  conversion.onProgress = onProgress
  await conversion.execute()
  if (!target.buffer?.byteLength) throw new Error('Empty browser compression output')
  return new Blob([target.buffer], { type: format.mimeType })
}

self.onmessage = async ({ data }: MessageEvent<{ values: ToolValues }>) => {
  const values = data.values
  const file = (values.files as File[])[0]
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const sendStatus = (zh: string, en: string) =>
    self.postMessage({ type: 'status', value: b(zh, en) })
  let software: Awaited<ReturnType<typeof openSoftwareFile>> | undefined
  let cachedProbe: ReturnType<typeof probeSoftwareMedia> | undefined
  const getSoftware = async () => {
    if (!software) {
      sendStatus('正在加载本地软件编解码器…', 'Loading the local software codec…')
      software = await openSoftwareFile(file)
      cachedProbe = probeSoftwareMedia(software.core, software.path)
    }
    return { ...software, probe: cachedProbe! }
  }
  try {
    sendStatus('正在读取视频时长与轨道…', 'Reading video duration and tracks…')
    const format = String(values.format)
    const webm = format === 'webm'
    if (!webm && format !== 'mp4') throw new Error('Invalid compression format')
    const requestedFrameRate = Number(values.frameRate)
    let videoTrack: InputVideoTrack | null = null
    let audioTrack: InputAudioTrack | null = null
    let duration: number
    let naturalWidth: number
    let naturalHeight: number
    let sourceRate: number
    let hasAudio: boolean
    let useSoftware = false
    try {
      videoTrack = await input.getPrimaryVideoTrack()
      if (!videoTrack) throw new Error('Browser found no video track')
      audioTrack = await input.getPrimaryAudioTrack()
      hasAudio = audioTrack !== null
      duration = await input.computeDuration()
      naturalWidth = await videoTrack.getDisplayWidth()
      naturalHeight = await videoTrack.getDisplayHeight()
      sourceRate =
        requestedFrameRate > 0 ? (await videoTrack.computePacketStats(100)).averagePacketRate : 0
      if (!(duration > 0 && Number.isFinite(duration) && naturalWidth > 0 && naturalHeight > 0))
        throw new Error('Invalid browser media metadata')
    } catch {
      useSoftware = true
      const { probe } = await getSoftware()
      const video = softwareTrack(probe, 'video')
      if (!video) throw new LocalizedError('文件中没有视频轨道。', 'The file has no video track.')
      hasAudio = Boolean(softwareTrack(probe, 'audio'))
      duration = trackDuration(probe, video) ?? 0
      const size = videoSize(video)
      naturalWidth = size.width
      naturalHeight = size.height
      sourceRate = videoRate(video)
    }
    if (!Number.isFinite(duration) || duration <= 0)
      throw new LocalizedError('无法读取有效的视频时长。', 'Cannot read a valid video duration.')
    const target = values.compressionMode === 'target' ? targetBytes(values, 256) : 0
    const keepAudio =
      hasAudio && (target ? values.targetAudio !== 'remove' : Number(values.audioBitrate) > 0)
    let supportedAudioBitrates = audioRates
    if (keepAudio && audioTrack && !useSoftware) {
      try {
        const audioConfig = {
          numberOfChannels: await audioTrack.getNumberOfChannels(),
          sampleRate: await audioTrack.getSampleRate(),
        }
        const support = await Promise.all(
          (target ? audioRates : [Number(values.audioBitrate) * 1000]).map(async (bitrate) =>
            (await canEncodeAudio(webm ? 'opus' : 'aac', { ...audioConfig, bitrate }))
              ? bitrate
              : 0,
          ),
        )
        const valid = support.filter((bitrate) => bitrate > 0)
        if (valid.length) supportedAudioBitrates = valid
        else useSoftware = true
      } catch {
        useSoftware = true
      }
    }
    let bitrates = target
      ? targetVideoBitrates(target, duration, keepAudio, supportedAudioBitrates[0])
      : {
          video: Number(values.videoBitrate) * 1000,
          audio: keepAudio ? Number(values.audioBitrate) * 1000 : 0,
        }
    if (target && keepAudio) {
      const audio = supportedAudioBitrates.filter((rate) => rate <= bitrates.audio).at(-1)!
      bitrates.video += bitrates.audio - audio
      bitrates.audio = audio
    }
    const maximum = values.resolution === 'original' ? 0 : Number(values.resolution)
    let ratio = maximum > 0 ? Math.min(1, maximum / Math.min(naturalWidth, naturalHeight)) : 1
    const frameRate =
      requestedFrameRate > 0 ? Math.min(requestedFrameRate, sourceRate || requestedFrameRate) : 0
    const attempts = target ? 5 : 1
    let progress = 0
    for (let attempt = 0; attempt < attempts; attempt++) {
      const width = Math.max(2, Math.floor((naturalWidth * ratio) / 2) * 2)
      const height = Math.max(2, Math.floor((naturalHeight * ratio) / 2) * 2)
      sendStatus(
        `正在压缩 · 第 ${attempt + 1} 次 · 视频 ${(bitrates.video / 1000).toFixed(0)} kbps · 音频 ${(bitrates.audio / 1000).toFixed(0)} kbps`,
        `Compressing · attempt ${attempt + 1} · video ${(bitrates.video / 1000).toFixed(0)} kbps · audio ${(bitrates.audio / 1000).toFixed(0)} kbps`,
      )
      const onProgress = (value: number) => {
        progress = Math.max(progress, Math.min(0.99, (attempt + value) / attempts))
        self.postMessage({ type: 'progress', value: progress })
      }
      let blob: Blob | undefined
      if (!useSoftware && videoTrack) {
        try {
          blob = await compressInBrowser(
            input,
            videoTrack,
            audioTrack,
            { webm, width, height, frameRate, ...bitrates },
            onProgress,
          )
        } catch {
          useSoftware = true
          supportedAudioBitrates = audioRates
          input.dispose()
        }
      }
      if (!blob) {
        const { core, path, probe } = await getSoftware()
        const video = softwareTrack(probe, 'video')
        const audio = softwareTrack(probe, 'audio')
        if (!video || (keepAudio && !audio)) throw new Error('Missing required media tracks')
        videoSize(video)
        sendStatus('正在使用本地软件编解码器压缩…', 'Compressing with the local software codec…')
        const limitRate = frameRate > 0 && (!sourceRate || sourceRate > frameRate)
        const filters = `scale=${width}:${height},setsar=1${limitRate ? `,fps=${frameRate}` : ''}`
        const args = ['-i', path, '-map', `0:${video.index}`, '-vf', filters]
        if (keepAudio && audio)
          args.push(
            '-map',
            `0:${audio.index}`,
            ...softwareAudioArgs(format, bitrates.audio, audio.channels),
          )
        else args.push('-an')
        args.push(...softwareVideoArgs(format, bitrates.video))
        blob = bytesBlob(
          softwareOutput(core, `compressed.${format}`, args, (seconds) =>
            onProgress(seconds / duration),
          ),
          `video/${format}`,
        )
      }
      if (!target || blob.size <= target) {
        const name = `${file.name.replace(/\.[^.]+$/, '') || 'video'}-compressed.${values.format}`
        const files = [{ name, blob }]
        self.postMessage({ type: 'progress', value: 1 })
        self.postMessage({
          type: 'result',
          value: {
            summary: compressionSummary(file.size, files),
            files,
            details: [
              b(
                `${width} × ${height}；${duration.toFixed(2)} 秒；视频 ${(bitrates.video / 1000).toFixed(0)} kbps；${keepAudio ? `音频 ${(bitrates.audio / 1000).toFixed(0)} kbps` : '无音轨'}${frameRate ? `；${frameRate.toFixed(2)} fps` : ''}${target ? `；目标 ≤ ${displayBytes(target)}` : ''}`,
                `${width} × ${height}; ${duration.toFixed(2)} seconds; video ${(bitrates.video / 1000).toFixed(0)} kbps; ${keepAudio ? `audio ${(bitrates.audio / 1000).toFixed(0)} kbps` : 'no audio'}${frameRate ? `; ${frameRate.toFixed(2)} fps` : ''}${target ? `; target ≤ ${displayBytes(target)}` : ''}`,
              ),
            ],
          },
        })
        return
      }
      sendStatus(
        `输出 ${displayBytes(blob.size)} 超出目标，正在调整码率与尺寸…`,
        `Output ${displayBytes(blob.size)} exceeds the target; adjusting bitrates and dimensions…`,
      )
      const factor = Math.min(0.8, (target / blob.size) * 0.85)
      bitrates = {
        video: Math.max(16000, Math.floor(bitrates.video * factor)),
        audio: keepAudio
          ? (supportedAudioBitrates.filter((rate) => rate <= bitrates.audio * factor).at(-1) ??
            supportedAudioBitrates[0])
          : 0,
      }
      ratio *= Math.max(0.25, Math.sqrt(factor))
    }
    throw new LocalizedError(
      `无法压缩至 ${displayBytes(target)}。请增大目标大小，或选择移除音轨。`,
      `Cannot fit ${displayBytes(target)}. Increase the target size or remove audio.`,
    )
  } catch (error) {
    self.postMessage({
      type: 'error',
      value:
        error instanceof LocalizedError
          ? error.messages
          : b(
              '视频压缩失败，请检查文件，或尝试缩短视频、降低分辨率。',
              'Video compression failed. Check the file, or try a shorter clip or lower resolution.',
            ),
    })
  } finally {
    input.dispose()
    software?.close()
  }
}
