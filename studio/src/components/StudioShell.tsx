import { useState, useEffect, useRef, type ReactNode } from 'react'
import { PanelLeft, Search, Check, ChevronDown } from 'lucide-react'
import logo from '../wordmark.svg'
import { pages, type Page } from '../pages'
import { Settings } from './Settings'
import type { DemoControls } from './settings/DemoStateSelect'
import { AppearanceContext, useAppearance } from './settings/useAppearance'
import { SettingsPage } from './settings/SettingsPage'
import { SettingsButton } from './settings/SettingsButton'
import { Navigation } from './Navigation'
import { Ribbons } from './Ribbons'
import { Button } from './ui/Button'
import { GlassContainer } from './ui/GlassContainer'
import { IconButton } from './ui/IconButton'

interface Props {
  state: string
  offline: boolean
  page: Page | 'Settings'
  title?: string
  navigate: (page: Page) => void
  children: ReactNode
  demo?: DemoControls & { initialSettings?: boolean }
  preferences?: (close: () => void) => ReactNode
  searchField?: ReactNode
  inspecting?: boolean
  stamp?: ReactNode
  plan?: ReactNode
  onSettings?: () => void
  onFind?: () => void
}

// Typing in a field keeps its letters: the single-key shortcuts stand down.
function isTyping() {
  const element = document.activeElement
  if (!(element instanceof HTMLElement)) return false
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    element.isContentEditable
  )
}

export function StudioShell({
  state,
  offline,
  page,
  title,
  navigate,
  children,
  demo,
  preferences,
  searchField,
  inspecting,
  stamp,
  plan,
  onSettings,
  onFind,
}: Props) {
  const appearance = useAppearance(!!demo)
  const { dark, solid } = appearance
  const liveSettings = page === 'Settings'
  const [showSettings, setShowSettings] = useState(demo?.initialSettings ?? false)
  const heading = useRef<HTMLHeadingElement>(null)
  const previous = useRef<{ scroll: number; focus: Element | null }>({ scroll: 0, focus: null })
  const [folded, setFolded] = useState(false)
  const [settings, setSettings] = useState(false)

  useEffect(() => {
    if (inspecting) setSettings(false)
  }, [inspecting])

  useEffect(() => {
    if (liveSettings) heading.current?.focus()
  }, [liveSettings])

  const swipe = useRef<{ x: number; y: number } | null>(null)
  const returning = useRef(false)

  function restore() {
    const { focus, scroll } = previous.current
    const trigger =
      focus instanceof HTMLElement && focus !== document.body && focus.getClientRects().length
        ? focus
        : Array.from(document.querySelectorAll<HTMLElement>('.settings-entry')).find(
            (button) => button.getClientRects().length,
          )
    trigger?.focus({ preventScroll: true })
    window.scrollTo(0, scroll)
  }

  useEffect(() => {
    if (liveSettings || !returning.current) return
    returning.current = false
    requestAnimationFrame(restore)
  }, [liveSettings])

  function toggleLive() {
    if (liveSettings) returning.current = true
    else previous.current = { scroll: window.scrollY, focus: document.activeElement }
    onSettings?.()
  }

  function toggleSettings() {
    if (showSettings) {
      setShowSettings(false)
      requestAnimationFrame(restore)
      return
    }
    previous.current = { scroll: window.scrollY, focus: document.activeElement }
    setShowSettings(true)
    window.scrollTo(0, 0)
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }

  function goTo(destination: Page) {
    setShowSettings(false)
    navigate(destination)
  }

  // The live app opens the finder; the demo keeps its page search.
  function find() {
    if (onFind) return onFind()
    if (showSettings || !searchField) goTo('Tasks')
    requestAnimationFrame(() => {
      const input = document.getElementById('find')
      input?.focus()
      if (searchField && input instanceof HTMLInputElement) input.select()
    })
  }
  function focusTaskSearch() {
    const input = document.getElementById('find')
    if (!(input instanceof HTMLInputElement)) return
    input.focus()
    input.select()
  }
  const inSettings = showSettings || liveSettings
  const toggle = demo ? toggleSettings : toggleLive
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return
      const modifier = event.metaKey || event.ctrlKey
      if (modifier && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        find()
      } else if (event.key === '/' && !modifier && page === 'Tasks' && !isTyping()) {
        event.preventDefault()
        focusTaskSearch()
      } else if (
        (demo || onSettings) &&
        ((modifier && event.key === ',') || (inSettings && event.key === 'Escape'))
      ) {
        event.preventDefault()
        toggle()
      }
    }
    addEventListener('keydown', shortcut)
    return () => removeEventListener('keydown', shortcut)
  }, [navigate, searchField, demo, showSettings, liveSettings, onSettings, onFind, page])
  const status = (
    <Button
      className="source-menu"
      aria-label={state + ' · Studio preferences'}
      onClick={() => setSettings(true)}
    >
      <i className={offline ? 'disconnected' : ''} />
      <span>{state}</span>
      <ChevronDown size={15} />
    </Button>
  )

  return (
    <div
      className={[
        'studio theme',
        demo ? 'demo' : 'live',
        dark ? 'dark' : 'light',
        solid ? 'solid' : '',
        appearance.reduceMotion ? 'reduce-motion' : '',
        showSettings || liveSettings ? 'in-settings' : '',
        folded ? 'folded' : '',
      ].join(' ')}
    >
      {!demo && (
        <style>{`
          .live.in-settings .lens { display: none }
          .live.reduce-motion *, .live.reduce-motion *::before, .live.reduce-motion *::after {
            transition: none !important;
            animation: none !important;
          }
        `}</style>
      )}
      <Ribbons />
      <GlassContainer as="aside">
        <header>
          <img src={logo} alt="nativ" />
          <IconButton
            className="collapse"
            label={folded ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setFolded(!folded)}
          >
            <PanelLeft size={19} />
          </IconButton>
        </header>
        <div className="stamp-side">{stamp}</div>
        <Navigation
          page={liveSettings ? 'Overview' : page}
          navigate={goTo}
          inactive={showSettings || liveSettings}
        />
        <div className="sidebar-bottom">
          {status}
          <SettingsButton open={inSettings} toggle={toggle} />
        </div>
      </GlassContainer>
      <main
        onTouchStart={(e) => {
          swipe.current = (e.target as HTMLElement).closest('input,select')
            ? null
            : { x: e.touches[0].clientX, y: e.touches[0].clientY }
        }}
        onTouchEnd={(e) => {
          if (!swipe.current || !matchMedia('(max-width: 680px)').matches) return
          const dx = e.changedTouches[0].clientX - swipe.current.x,
            dy = e.changedTouches[0].clientY - swipe.current.y
          swipe.current = null
          if (Math.abs(dx) <= 65 || Math.abs(dx) <= 1.7 * Math.abs(dy)) return
          if (showSettings) {
            if (dx > 0) toggleSettings()
            return
          }
          if (liveSettings) {
            if (dx > 0) toggleLive()
            return
          }
          const target = pages[pages.indexOf(page) + (dx > 0 ? -1 : 1)]
          if (target) navigate(target)
        }}
      >
        <div className="top">
          <img src={logo} alt="nativ" />
          <h1 ref={heading} tabIndex={showSettings || liveSettings ? -1 : undefined}>
            {showSettings ? 'Settings' : (title ?? page)}
          </h1>
          {plan && !inSettings && <div className="plan-slot">{plan}</div>}
          {inSettings && (
            <Button className="settings-done" variant="glass" onClick={toggle}>
              <Check size={17} /> Done
            </Button>
          )}
          <div className="flex" hidden={showSettings}>
            {status}
            <Button
              aria-keyshortcuts="Control+k Meta+k"
              onClick={find}
              className="search"
              variant="glass"
            >
              <Search size={19} />
              <span>Find a page</span>
              <kbd>{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd>
            </Button>
            <SettingsButton mobile open={inSettings} toggle={toggle} />
          </div>
        </div>
        {stamp && <div className="stamp-main">{stamp}</div>}
        {searchField && (
          <div className="page-search" hidden={showSettings}>
            {searchField}
          </div>
        )}
        {showSettings && demo && <SettingsPage appearance={appearance} demo={demo} navigate={goTo} />}
        {demo ? (
          <div hidden={showSettings}>{children}</div>
        ) : (
          <AppearanceContext.Provider value={appearance}>{children}</AppearanceContext.Provider>
        )}
      </main>
      {settings && !inspecting && (
        <Settings
          dark={dark}
          solid={solid}
          toggleGlass={appearance.setSolid}
          toggleTheme={(value) => appearance.setScheme(value ? 'Dark' : 'Light')}
          demo={demo}
          close={() => setSettings(false)}
        >
          {appearance.warning && <small role="alert">{appearance.warning}</small>}
          {preferences?.(() => setSettings(false))}
        </Settings>
      )}
    </div>
  )
}
