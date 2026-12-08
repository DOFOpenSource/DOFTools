import { useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { IconButton, ToolUI } from '../components/controls'
import { useHoverEnabled } from '../lib/hover'
import { useLocale } from '../lib/i18n'
import { vocalProjectFormats, vocalProjectHelpTitle } from './vocal-project-formats'

export function VocalProjectFormatGuide() {
  const { t, resolve } = useLocale()
  return (
    <ul
      className="vocal-project-format-list"
      aria-label={resolve(vocalProjectHelpTitle)}
      tabIndex={0}
    >
      {vocalProjectFormats.map(({ id, extensions, software, detail, reader, writer }) => (
        <li key={id}>
          <div className="vocal-project-format-heading">
            <strong>{extensions.map((ext) => `.${ext}`).join(' / ')}</strong>
            <span>
              {writer
                ? t('输入 / 输出', 'Input / output')
                : reader
                  ? t('仅输入', 'Input only')
                  : t('暂不支持', 'Unsupported')}
            </span>
          </div>
          <div>{software}</div>
          <p>{resolve(detail)}</p>
        </li>
      ))}
    </ul>
  )
}

export function VocalProjectHelpButton({
  openWindow,
  busy,
}: {
  openWindow?: () => void
  busy: boolean
}) {
  const { resolve } = useLocale()
  const hover = useHoverEnabled()
  const [open, setOpen] = useState(false)
  const title = resolve(vocalProjectHelpTitle)
  return (
    <>
      <IconButton
        className="vocal-project-help-button"
        title={hover ? title : undefined}
        aria-label={title}
        aria-haspopup={openWindow ? undefined : 'dialog'}
        disabled={!openWindow && busy}
        onClick={openWindow ?? (() => setOpen(true))}
      >
        <CircleHelp size={17} aria-hidden="true" />
      </IconButton>
      {!openWindow && open && (
        <ToolUI.Dialog
          open
          title={title}
          onClose={() => setOpen(false)}
          className="vocal-project-help-dialog"
        >
          <VocalProjectFormatGuide />
        </ToolUI.Dialog>
      )}
    </>
  )
}
