import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'

const HoverContext = createContext(false)

export function HoverProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false)

  useLayoutEffect(() => {
    const root = document.documentElement
    const hover = window.matchMedia('(hover: hover) and (pointer: fine)')
    const coarse = window.matchMedia('(any-pointer: coarse)')
    let mouse: boolean | undefined
    let applied: boolean | undefined

    const update = () => {
      // On hybrid devices, start without hover until a real mouse event arrives.
      const next = mouse ?? (!navigator.maxTouchPoints && !coarse.matches && hover.matches)
      if (applied === next) return
      applied = next
      root.toggleAttribute('data-hover-enabled', next)
      setEnabled(next)
    }
    const onPointer = ({ pointerType }: PointerEvent) => {
      if (pointerType !== 'mouse' && pointerType !== 'touch' && pointerType !== 'pen') return
      const next = pointerType === 'mouse'
      if (mouse === next) return
      mouse = next
      update()
    }
    const events = ['pointerover', 'pointermove', 'pointerdown'] as const

    update()
    hover.addEventListener('change', update)
    coarse.addEventListener('change', update)
    for (const event of events)
      window.addEventListener(event, onPointer, { capture: true, passive: true })
    return () => {
      hover.removeEventListener('change', update)
      coarse.removeEventListener('change', update)
      for (const event of events) window.removeEventListener(event, onPointer, true)
      root.removeAttribute('data-hover-enabled')
    }
  }, [])

  return <HoverContext.Provider value={enabled}>{children}</HoverContext.Provider>
}

export function useHoverEnabled() {
  return useContext(HoverContext)
}
