import { LocalizedError } from '../../lib/locale'
import type { VocalEngineOptions } from '../vocal-project-formats'
import engineUrl from './vendor/libresvip-web-v1.4.0.wasm-gzip.bin?url'

type EngineExports = WebAssembly.Exports & {
  memory: WebAssembly.Memory
  alloc: (size: number) => number
  dealloc: (pointer: number, size: number) => void
  convert_with_options: (...args: number[]) => number
  result_ptr: () => number
  result_len: () => number
  warnings_json: () => number
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const result = (api: EngineExports) =>
  new Uint8Array(api.memory.buffer, api.result_ptr() >>> 0, api.result_len() >>> 0)

function readWarnings(api: EngineExports) {
  api.warnings_json()
  const warnings: { kind: string; detail: string }[] = JSON.parse(decoder.decode(result(api)))
  return Array.from(new Set(warnings.map(({ kind, detail }) => `${kind}: ${detail}`)))
}

export async function loadVocalProjectEngine() {
  let bytes: ArrayBuffer
  try {
    const asset = await fetch(engineUrl)
    if (!asset.ok) throw new Error(`HTTP ${asset.status}`)
    bytes = await asset.arrayBuffer()
  } catch {
    throw new LocalizedError(
      '无法读取本地工程转换引擎。请联网刷新或更新离线资源。',
      'Could not read the local project converter. Reload online or update your offline resources.',
    )
  }

  let module: WebAssembly.Module
  try {
    // The browser may already have decoded an HTTP gzip response.
    const header = new Uint8Array(bytes)
    if (header[0] === 0x1f && header[1] === 0x8b)
      bytes = await new Response(
        new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
      ).arrayBuffer()
    module = await WebAssembly.compile(bytes)
  } catch {
    throw new LocalizedError(
      '本地工程转换引擎未能启动。请更新浏览器或重新保存离线资源。',
      'Could not start the local project converter. Update your browser or save offline resources again.',
    )
  }

  let instance: EngineExports | undefined
  return {
    convert(
      input: Uint8Array,
      from: string,
      to: string,
      inputOptions: VocalEngineOptions = {},
      outputOptions: VocalEngineOptions = {},
    ) {
      try {
        const api = (instance ??= new WebAssembly.Instance(module, {}).exports as EngineExports)
        const parameters = [
          from,
          to,
          JSON.stringify(inputOptions),
          JSON.stringify(outputOptions),
        ].map((value) => encoder.encode(value))
        const size = parameters.reduce((length, value) => length + value.length, input.length)
        const pointer = api.alloc(size) >>> 0
        try {
          const memory = new Uint8Array(api.memory.buffer, pointer, size)
          memory.set(input)
          const args = [pointer, input.length]
          let offset = input.length
          for (const value of parameters) {
            memory.set(value, offset)
            args.push(pointer + offset, value.length)
            offset += value.length
          }
          const code = api.convert_with_options(...args)
          if (code !== 0) {
            const reason = decoder.decode(result(api).subarray(0, 700)).trim()
            throw new LocalizedError(
              `工程转换失败：${reason || '格式不兼容。'}`,
              `Project conversion failed: ${reason || 'Incompatible format.'}`,
            )
          }
          // warnings_json replaces the last result; copy its file data first.
          const bytes = result(api).slice()
          return { bytes, warnings: readWarnings(api) }
        } finally {
          api.dealloc(pointer, size)
        }
      } catch (error) {
        if (!(error instanceof WebAssembly.RuntimeError)) throw error
        // A Rust panic can leave this instance's state inconsistent.
        instance = undefined
        throw new LocalizedError(
          '转换引擎无法处理此工程。',
          'The conversion engine could not process this project.',
        )
      }
    },
  }
}
