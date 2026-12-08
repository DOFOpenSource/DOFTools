import { bilingual as b, type LocalizedText } from '../lib/locale'

export const vocalProjectToolId = 'vocal-project-convert'
export const vocalProjectHelpTitle = b('歌姬工程格式', 'Vocal project formats')
export const vocalProjectMaxMiB = 32

export type VocalEngineOptions = Record<string, string | boolean | number>
type Reader = { plugin: string; signature?: string }
type Writer = { options?: VocalEngineOptions }

type Format = {
  id: string
  extensions: readonly [string, ...string[]]
  software: string
  detail: LocalizedText
} & ({ reader: Reader; writer?: Writer } | { reader?: never; writer?: never })

type ReadableFormat = Format & { reader: Reader }
export type VocalProjectTarget = ReadableFormat & { writer: Writer }

// Upstream metadata does not distinguish readable formats from writable ones.
export const vocalProjectFormats: readonly Format[] = [
  {
    id: 'vsq',
    extensions: ['vsq'],
    software: 'VOCALOID 2',
    detail: b(
      '旧式 MIDI 容器中的声乐工程。输出歌词受 Shift_JIS 限制。',
      'Legacy vocal project in a MIDI container. Output lyrics use Shift_JIS.',
    ),
    reader: { plugin: 'vsq', signature: 'MThd' },
    writer: {},
  },
  {
    id: 'vsqx',
    extensions: ['vsqx'],
    software: 'VOCALOID 3 / 4',
    detail: b('XML 工程。可读 V3 和 V4，输出 V4。', 'XML project. Reads V3 and V4 and writes V4.'),
    reader: { plugin: 'vsqx' },
    writer: {},
  },
  {
    id: 'vpr',
    extensions: ['vpr'],
    software: 'VOCALOID 5 / 6',
    detail: b(
      'ZIP 中的 JSON 工程，可保留兼容的内嵌伴奏。不是酷狗 VPR。',
      'JSON project in a ZIP container. Compatible embedded backing audio is preserved. Not Kugou VPR.',
    ),
    reader: { plugin: 'vpr', signature: 'PK' },
    writer: {},
  },
  {
    id: 'ppsf-legacy',
    extensions: ['ppsf'],
    software: 'Piapro Studio (VOCALOID)',
    detail: b(
      '旧版二进制 PPSF，与 NT 的 ZIP 工程不兼容。不生成旧版插件工程。',
      'Legacy binary PPSF, incompatible with the NT ZIP format. Legacy plug-in projects are not generated.',
    ),
    reader: { plugin: 'ppsf', signature: 'PPSF' },
  },
  {
    id: 'ppsf-nt',
    extensions: ['ppsf'],
    software: 'Piapro Studio NT',
    detail: b(
      '内含 ppsf.json 的 ZIP 工程。输出使用 NT 1.3 之前的布局。',
      'ZIP project containing ppsf.json. Output uses the pre-1.3 NT layout.',
    ),
    reader: { plugin: 'ppsf', signature: 'PK' },
    writer: { options: { version_compatibility: '1222' } },
  },
  {
    id: 's5p',
    extensions: ['s5p'],
    software: 'Synthesizer V Editor',
    detail: b('初代编辑器的 JSON 工程。', 'JSON project for the first-generation editor.'),
    reader: { plugin: 's5p' },
    writer: {},
  },
  {
    id: 'svp',
    extensions: ['svp'],
    software: 'Synthesizer V Studio',
    detail: b(
      'Studio / Studio 2 的 JSON 工程。输出使用较早的 Studio 兼容布局。',
      'Studio / Studio 2 JSON project. Output uses the earlier Studio-compatible layout.',
    ),
    reader: { plugin: 'svp' },
    writer: {},
  },
  {
    id: 'ust',
    extensions: ['ust'],
    software: 'UTAU',
    detail: b(
      '单轨文本音序，支持 UTF-8 或 Shift_JIS 输入。',
      'Single-track text sequence. Reads UTF-8 or Shift_JIS.',
    ),
    reader: { plugin: 'ust' },
  },
  {
    id: 'uar',
    extensions: ['uar'],
    software: 'UTAU',
    detail: b(
      '用于分发音源或工程文件的安装档案，不是单独的歌唱音序。',
      'Install archive for distributing voicebanks or project files, not a singing sequence.',
    ),
  },
  {
    id: 'ustx',
    extensions: ['ustx'],
    software: 'OpenUtau',
    detail: b(
      '基于 YAML 的多轨工程，与 UST 文本格式不同。',
      'YAML-based multitrack project, distinct from the UST text format.',
    ),
    reader: { plugin: 'ustx' },
    writer: {},
  },
  {
    id: 'ccs',
    extensions: ['ccs'],
    software: 'CeVIO',
    detail: b(
      '完整的 XML 工程。转换歌唱轨，不转换说话轨。',
      'Full XML project. Singing tracks are converted; talk tracks are not.',
    ),
    reader: { plugin: 'ccs' },
    writer: {},
  },
  {
    id: 'ccst',
    extensions: ['ccst'],
    software: 'CeVIO',
    detail: b(
      '独立的 XML 轨道文件，可读取其中的歌唱轨；说话轨不转换。',
      'Standalone XML track file. Reads singing tracks, not talk tracks.',
    ),
    reader: { plugin: 'ccs' },
  },
  {
    id: 'acep',
    extensions: ['acep'],
    software: 'ACE Studio',
    detail: b(
      '可读未加密的压缩 JSON 和 ACEP2；输出压缩 JSON 工程。',
      'Reads unencrypted compressed JSON and ACEP2. Writes a compressed JSON project.',
    ),
    reader: { plugin: 'acep' },
    writer: { options: { serialization: 'json' } },
  },
  {
    id: 'ace',
    extensions: ['ace'],
    software: 'ACE Virtual Singer',
    detail: b(
      '旧版 ACE 虚拟歌姬的 JSON 工程，不是 ACE Studio 的 ACEP。',
      'Legacy JSON project for ACE Virtual Singer, distinct from ACE Studio ACEP.',
    ),
    reader: { plugin: 'ace' },
    writer: {},
  },
  {
    id: 'ds',
    extensions: ['ds'],
    software: 'DiffSinger',
    detail: b(
      'JSON 推理参数，以时长表达节奏。输入按 120 BPM 读取。',
      'JSON inference parameters use durations. Read at 120 BPM.',
    ),
    reader: { plugin: 'ds' },
  },
  {
    id: 'nep',
    extensions: ['nep'],
    software: 'NNSVS / N-Editor',
    detail: b(
      'N-Editor 工程档案。当前引擎没有对应的读写实现。',
      'N-Editor project archive. The engine has no adapter for it.',
    ),
  },
  {
    id: 'tssln',
    extensions: ['tssln'],
    software: 'VoiSona',
    detail: b(
      '桌面版 JUCE ValueTree 工程，支持 1.8.0 起的布局。',
      'Desktop JUCE ValueTree project, supporting the layout from version 1.8.0 onward.',
    ),
    reader: { plugin: 'tssln' },
    writer: {},
  },
  {
    id: 'tssprj',
    extensions: ['tssprj'],
    software: 'VoiSona',
    detail: b(
      '桌面版的另一种文件，不能当作 TSSLN 读写。',
      'A separate desktop format. It cannot be read or written as TSSLN.',
    ),
  },
  {
    id: 'tsmsln',
    extensions: ['tsmsln'],
    software: 'VoiSona Mobile',
    detail: b(
      '移动版二进制工程，仅作输入；内嵌伴奏可以随 VPR 一起输出。',
      'Mobile binary project, input only. Embedded backing audio can be carried over to VPR.',
    ),
    reader: { plugin: 'tsmsln' },
  },
  {
    id: 'musicxml',
    extensions: ['musicxml'],
    software: 'MusicXML / NEUTRINO',
    detail: b(
      '未压缩的通用 XML 乐谱，可作为 NEUTRINO 输入，不包含声库或渲染结果。',
      'Uncompressed score interchange format. Can be used as NEUTRINO input; contains no voicebank or rendered audio.',
    ),
    reader: { plugin: 'musicxml' },
    writer: {},
  },
  {
    id: 'mxl',
    extensions: ['mxl'],
    software: 'MusicXML / NEUTRINO',
    detail: b(
      '压缩乐谱，ZIP 内用容器清单指定主 MusicXML 文件。',
      'Compressed score. The ZIP container manifest identifies the main MusicXML file.',
    ),
    reader: { plugin: 'musicxml', signature: 'PK' },
    writer: {},
  },
  {
    id: 'dv',
    extensions: ['dv'],
    software: 'DeepVocal',
    detail: b('DeepVocal 二进制工程。', 'DeepVocal binary project.'),
    reader: { plugin: 'dv', signature: 'SHARPKEY' },
    writer: {},
  },
  {
    id: 'sk',
    extensions: ['sk'],
    software: 'Sharpkey',
    detail: b(
      '仅尝试读取兼容 DeepVocal 解析器的旧工程。',
      'Reads legacy projects compatible with the DeepVocal parser.',
    ),
    reader: { plugin: 'dv', signature: 'SHARPKEY' },
  },
  {
    id: 'mid',
    extensions: ['mid', 'midi'],
    software: 'Standard MIDI',
    detail: b(
      '通用音符、节拍和歌词交换格式；输入分通道读取，统一输出 .mid。',
      'Interchange for notes, tempo and lyrics. Input channels are split into tracks; output uses .mid.',
    ),
    reader: { plugin: 'mid', signature: 'MThd' },
    writer: { options: { remove_symbols: false } },
  },
]

export const vocalProjectReaders = vocalProjectFormats.filter(
  (format): format is ReadableFormat => !!format.reader,
)
export const vocalProjectWriters = vocalProjectReaders.filter(
  (format): format is VocalProjectTarget => !!format.writer,
)
export const vocalProjectAccept = [
  ...new Set(vocalProjectReaders.flatMap((format) => format.extensions.map((ext) => `.${ext}`))),
].join(',')
export const vocalProjectTargetOptions = [
  ...vocalProjectWriters.map(({ id, extensions: [ext], software }) => ({
    value: id,
    label: b(`.${ext} · ${software}`, `.${ext} · ${software}`),
  })),
  { value: 'all', label: b('全部（ZIP）', 'All (ZIP)') },
]
