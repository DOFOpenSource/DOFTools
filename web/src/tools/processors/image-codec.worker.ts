import { bilingual as b, LocalizedError } from '../../lib/locale'
import type { ToolValues } from '../registry'
import { bytesBlob, finished } from './shared'
import {
  openSoftwareFile,
  probeSoftwareMedia,
  softwareImageArgs,
  softwareOutput,
  softwareTrack,
  videoSize,
} from './software-media'

self.onmessage = async ({ data }: MessageEvent<{ values: ToolValues }>) => {
  const { values } = data
  let close: (() => void) | undefined
  try {
    const [file] = values.files as File[]
    const { core, path, close: release } = await openSoftwareFile(file)
    close = release
    const raw = values.mode === 'encode'
    const format = raw ? String(values.format) : 'png'
    if (!['png', 'jpg', 'webp'].includes(format)) throw new Error('Invalid image format')
    const args: string[] = []
    if (raw) {
      const width = Number(values.width)
      const height = Number(values.height)
      if (
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width < 1 ||
        height < 1 ||
        width * height > 40_000_000 ||
        file.size !== width * height * 4
      )
        throw new Error('Invalid raw image dimensions')
      args.push('-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${width}x${height}`)
    }
    args.push('-i', path)
    if (!raw) {
      const image = softwareTrack(probeSoftwareMedia(core, path), 'video')
      if (!image)
        throw new LocalizedError('文件中没有可读取的图片。', 'No readable image was found.')
      videoSize(image)
      args.push('-map', `0:${image.index}`)
    }
    const quality = Math.max(0, Math.min(1, Number(values.quality ?? 0.9)))
    const name = `image.${format}`
    const mime = format === 'jpg' ? 'image/jpeg' : `image/${format}`
    const bytes = softwareOutput(core, name, [
      ...args,
      '-frames:v',
      '1',
      '-an',
      ...softwareImageArgs(format, quality),
    ])
    self.postMessage({
      type: 'result',
      value: finished([{ name, blob: bytesBlob(bytes, mime) }]),
    })
  } catch (error) {
    self.postMessage({
      type: 'error',
      value:
        error instanceof LocalizedError
          ? error.messages
          : b('软件编解码未能处理这张图片。', 'The software codec could not process this image.'),
    })
  } finally {
    close?.()
  }
}
