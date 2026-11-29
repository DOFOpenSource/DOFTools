import { LocalizedError } from '../../lib/locale'
import type { ToolRunContext, ToolValues } from '../registry'
import { finished, inputFiles, outputName, pause, status } from './shared'
import { runWorker } from './worker-client'

async function softwareImage(values: ToolValues, context: ToolRunContext) {
  const result = await runWorker(
    new Worker(new URL('./image-codec.worker.ts', import.meta.url), { type: 'module' }),
    values,
    context,
  )
  const blob = result.files?.[0]?.blob
  if (!blob) throw new Error('Empty software image output')
  return blob
}

async function decodeImage(file: Blob) {
  const url = URL.createObjectURL(file)
  const image = new Image()
  try {
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function loadToolImage(file: File, context: ToolRunContext) {
  context.signal.throwIfAborted()
  try {
    return await decodeImage(file)
  } catch {
    context.signal.throwIfAborted()
    status(context, `正在用软件解码 ${file.name}`, `Decoding ${file.name} in software`)
    const png = await softwareImage({ mode: 'decode', files: [file] }, context)
    context.signal.throwIfAborted()
    return decodeImage(png)
  }
}

export async function canvasBlob(
  canvas: HTMLCanvasElement,
  type: string,
  context: ToolRunContext,
  quality = 0.9,
) {
  context.signal.throwIfAborted()
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, quality),
  ).catch(() => null)
  context.signal.throwIfAborted()
  if (blob?.type === type && blob.size) return blob
  const format = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[type]
  if (!format)
    throw new LocalizedError(
      '浏览器不支持所选图片格式。',
      'This browser cannot encode the selected image format.',
    )
  status(context, '正在使用本地软件编码图片…', 'Encoding the image in software…')
  const { width, height } = canvas
  const rgba = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
  return softwareImage(
    {
      mode: 'encode',
      files: [new File([rgba.buffer as ArrayBuffer], 'pixels.rgba')],
      format,
      width,
      height,
      quality,
    },
    context,
  )
}
export async function convertImages(values: ToolValues, context: ToolRunContext) {
  const files = inputFiles(values, 100, true)
  const result = []
  const type = values.format === 'jpg' ? 'image/jpeg' : `image/${values.format}`
  for (const [index, file] of files.entries()) {
    status(context, `正在转换 ${file.name}`, `Converting ${file.name}`)
    const canvas = document.createElement('canvas')
    try {
      const image = await loadToolImage(file, context)
      context.signal.throwIfAborted()
      if (image.naturalWidth * image.naturalHeight > 40000000)
        throw new LocalizedError(
          '图片不能超过 4000 万像素。',
          'Images must not exceed 40 megapixels.',
        )
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d')!
      if (type === 'image/jpeg') {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      }
      ctx.drawImage(image, 0, 0)
      const blob = await canvasBlob(canvas, type, context, Number(values.quality) / 100)
      result.push({
        name: `${files.length > 1 ? `${index + 1}-` : ''}${outputName(file.name, String(values.format))}`,
        blob,
      })
      context.onProgress((index + 1) / files.length)
      await pause(context.signal)
    } finally {
      canvas.width = canvas.height = 0
    }
  }
  return finished(result)
}
