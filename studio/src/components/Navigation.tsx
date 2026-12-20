import { Button } from './ui/Button'
import { LayoutGrid, UsersRound, ListChecks, Activity, SlidersHorizontal } from 'lucide-react'
import { useRef, useState, type PointerEvent } from 'react'
import { pages, type Page } from '../studio'
const symbols = [LayoutGrid, UsersRound, ListChecks, Activity, SlidersHorizontal]
export function Navigation({
  page,
  navigate,
  inactive,
}: {
  page: Page
  navigate: (p: Page) => void
  inactive?: boolean
}) {
  const [candidate, setCandidate] = useState<Page>()
  const moved = useRef(false)
  const start = useRef<number | null>(null)
  function slide(e: PointerEvent<HTMLElement>) {
    if (start.current === null || (Math.abs(start.current - e.clientX) < 5 && !moved.current)) return
    moved.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    const box = e.currentTarget.getBoundingClientRect()
    const index = Math.floor(((e.clientX - box.left) * pages.length) / box.width)
    setCandidate(pages[Math.max(0, Math.min(pages.length - 1, index))])
  }
  return (
    <nav
      aria-label="Studio"
      onPointerDown={(e) => {
        moved.current = false
        if (e.isPrimary && matchMedia('(max-width: 680px)').matches) start.current = e.clientX
      }}
      onPointerMove={slide}
      onPointerUp={() => {
        start.current = null
        if (candidate) navigate(candidate)
        setCandidate(undefined)
      }}
      onPointerCancel={() => {
        start.current = null
        setCandidate(undefined)
      }}
    >
      <span
        className="lens"
        style={{ transform: 'translateX(' + pages.indexOf(candidate ?? page) * 100 + '%)' }}
      />
      {pages.map((name, i) => {
        const Icon = symbols[i]
        return (
          <Button
            key={name}
            onClick={(e) => {
              if (!moved.current || e.detail === 0) navigate(name)
            }}
            aria-label={name}
            title={name}
            aria-current={!inactive && name === page ? 'page' : undefined}
          >
            <Icon size={21} />
            <span>{name}</span>
          </Button>
        )
      })}
    </nav>
  )
}
