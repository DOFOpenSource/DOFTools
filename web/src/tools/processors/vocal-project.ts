import { LocalizedError } from '../../lib/locale'
import { vocalProjectMaxMiB, vocalProjectReaders } from '../vocal-project-formats'
import type { ToolRunContext, ToolValues } from '../registry'
import { inputFiles } from './shared'
import { runWorker } from './worker-client'

async function normalizeCcst(file: File, signal: AbortSignal) {
  const xml = new DOMParser().parseFromString(await file.text(), 'application/xml')
  signal.throwIfAborted()
  const definition = xml.documentElement
  const units = Array.from(definition.children).find((child) => child.localName === 'Units')
  if (xml.doctype || xml.querySelector('parsererror') || definition.localName !== 'Definition' || !units)
    throw new LocalizedError('无效的 CeVIO 单轨文件。', 'Invalid CeVIO track file.')

  // CeVIO stores a track's scene elements directly under Definition.
  const project = document.implementation.createDocument(null, 'Scenario')
  const root = project.documentElement
  const sequence = root.appendChild(project.createElement('Sequence'))
  const scene = sequence.appendChild(project.createElement('Scene'))
  for (const child of Array.from(definition.children)) {
    if (child.localName === 'Generation') root.insertBefore(project.importNode(child, true), sequence)
    else if (['Units', 'Groups', 'SoundSetting'].includes(child.localName))
      scene.appendChild(project.importNode(child, true))
  }
  return new File([new XMLSerializer().serializeToString(project)], file.name.replace(/\.ccst$/i, '.ccs'), {
    type: 'application/xml',
  })
}

export async function convertVocalProject(values: ToolValues, context: ToolRunContext) {
  context.signal.throwIfAborted()
  const [file] = inputFiles(values, vocalProjectMaxMiB)
  const extension = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase()
  if (!extension || !vocalProjectReaders.some((format) => format.extensions.includes(extension)))
    throw new LocalizedError(
      '不支持这个输入格式。可在格式说明中查看支持范围。',
      'This input format is unsupported. See the format guide for supported inputs.',
    )
  const input = extension === 'ccst' ? await normalizeCcst(file, context.signal) : file
  return runWorker(
    new Worker(new URL('./vocal-project.worker.ts', import.meta.url), { type: 'module' }),
    { ...values, files: [input] },
    context,
  )
}
