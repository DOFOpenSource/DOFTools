import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js'
import { bilingual as b, LocalizedError } from '../../lib/locale'
import type { ToolValues } from '../registry'
import { bytesBlob, inputFiles, outputName } from './shared'
import {
  openSoftwareFile,
  probeSoftwareMedia,
  softwareImageArgs,
  softwareOutput,
  softwareTrack,
  trackDuration,
  videoSize,
} from './software-media'

self.onmessage = async ({ data }: MessageEvent<{ values: ToolValues }>) => {
  const { values } = data
  const status = (zh: string, en: string) => self.postMessage({ type: 'status', value: b(zh, en) })
  let close: (() => void) | undefined
  try {
    const [file] = inputFiles(values)
    const format = String(values.format)
    const start = Number(values.start)
    const interval = Number(values.interval)
    const limit = Number(values.count)
    if (
      !['png', 'jpg', 'webp'].includes(format) ||
      !Number.isFinite(start) ||
      start < 0 ||
      !Number.isFinite(interval) ||
      interval < 0.1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new LocalizedError('提取帧参数无效。', 'Invalid frame extraction settings.')

    status('正在加载本地软件解码器…', 'Loading the local software decoder…')
    const source = await openSoftwareFile(file)
    close = source.close
    const { core, path } = source
    const info = probeSoftwareMedia(core, path)
    const video = softwareTrack(info, 'video')
    if (!video) throw new LocalizedError('文件中没有视频轨道。', 'The file has no video track.')
    const duration = trackDuration(info, video)
    if (duration !== undefined && start >= duration)
      throw new LocalizedError(
        '开始时间必须小于视频时长。',
        'The start time must be before the end of the video.',
      )
    const count =
      duration === undefined ? limit : Math.min(limit, Math.ceil((duration - start) / interval))
    const { width, height } = videoSize(video)
    const scale = Math.min(1, 1920 / Math.max(width, height))
    const size = `${Math.max(1, Math.round(width * scale))}:${Math.max(1, Math.round(height * scale))}`
    const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
    const manifest = []
    for (let index = 0; index < count; index++) {
      const time = start + interval * index
      status(
        `正在用软件解码提取第 ${index + 1} / ${count} 帧`,
        `Extracting frame ${index + 1} / ${count} in software`,
      )
      // Seek each requested time while keeping only one uncompressed frame in the worker.
      const bytes = softwareOutput(core, `frame.${format}`, [
        '-ss',
        String(time),
        '-i',
        path,
        '-map',
        `0:${video.index}`,
        '-an',
        '-vf',
        `scale=${size},setsar=1`,
        '-frames:v',
        '1',
        ...softwareImageArgs(format, 0.9),
      ])
      const name = `frame-${String(index + 1).padStart(4, '0')}-${time.toFixed(3)}s.${format}`
      const mime = format === 'jpg' ? 'image/jpeg' : `image/${format}`
      await zip.add(name, new BlobReader(bytesBlob(bytes, mime)), { level: 0 })
      manifest.push({ file: name, seconds: time })
      self.postMessage({ type: 'progress', value: (index + 1) / (count + 1) })
    }
    await zip.add('frames.json', new BlobReader(new Blob([JSON.stringify(manifest, null, 2)])))
    const blob = await zip.close()
    self.postMessage({ type: 'progress', value: 1 })
    self.postMessage({
      type: 'result',
      value: {
        summary: b(
          `已提取 ${count} 帧，ZIP 中包含时间记录。`,
          `Extracted ${count} frames. The ZIP includes timestamps.`,
        ),
        files: [{ name: outputName(file.name, 'frames.zip'), blob }],
      },
    })
  } catch (error) {
    self.postMessage({
      type: 'error',
      value:
        error instanceof LocalizedError
          ? error.messages
          : b(
              '帧提取失败，请检查视频或调整时间。',
              'Frame extraction failed. Check the video or adjust the time.',
            ),
    })
  } finally {
    close?.()
  }
}
