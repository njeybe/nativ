import { createContext, useContext, useEffect, useState } from 'react'

export const schemes = ['Dark', 'Light', 'System'] as const
export type Scheme = (typeof schemes)[number]

interface Appearance {
  scheme: Scheme
  solid: boolean | null
  reduceMotion: boolean
}

const defaults: Appearance = { scheme: 'Dark', solid: null, reduceMotion: false }

function load(storageKey: string) {
  try {
    const stored = localStorage.getItem(storageKey)
    if (stored === null) return { value: defaults, warning: '' }

    const value: Appearance = JSON.parse(stored)
    if (
      schemes.includes(value.scheme) &&
      (typeof value.solid === 'boolean' || value.solid === null) &&
      typeof value.reduceMotion === 'boolean'
    )
      return { value, warning: '' }
  } catch {
    return { value: defaults, warning: 'Could not load appearance. Using defaults.' }
  }
  return { value: defaults, warning: 'Saved appearance is invalid. Using defaults.' }
}

function useMedia(query: string) {
  const [media] = useState(() => matchMedia(query))
  const [matches, setMatches] = useState(media.matches)
  useEffect(() => {
    const update = () => setMatches(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [media])
  return matches
}

export function useAppearance(demo: boolean) {
  const storageKey = demo ? 'nativ-studio.demo.appearance.v1' : 'nativ-studio.live.appearance.v1'
  const [{ value, warning }, setAppearance] = useState(() => load(storageKey))
  const systemLight = useMedia('(prefers-color-scheme: light)')
  const systemSolid = useMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)')
  const systemMotion = useMedia('(prefers-reduced-motion: reduce)')

  function update(patch: Partial<Appearance>) {
    const next = { ...value, ...patch }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      setAppearance({ value: next, warning: 'Could not save appearance. Changes last until reload.' })
      return
    }
    setAppearance({ value: next, warning: '' })
  }

  return {
    scheme: value.scheme,
    dark: value.scheme === 'System' ? !systemLight : value.scheme === 'Dark',
    solid: value.solid ?? systemSolid,
    reduceMotion: value.reduceMotion || systemMotion,
    systemMotion,
    warning,
    setScheme: (scheme: Scheme) => update({ scheme }),
    setSolid: (solid: boolean) => update({ solid }),
    setMotion: (reduceMotion: boolean) => update({ reduceMotion }),
    reset: () => update(defaults),
    changed: value.scheme !== defaults.scheme || value.solid !== null || value.reduceMotion,
  }
}

export type AppearanceControls = ReturnType<typeof useAppearance>

export const AppearanceContext = createContext<AppearanceControls | null>(null)

export function useShellAppearance() {
  const appearance = useContext(AppearanceContext)
  if (!appearance) throw Error('Appearance controls require StudioShell.')
  return appearance
}
