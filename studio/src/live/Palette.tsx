import { useMemo, useState, type KeyboardEvent } from 'react'
import { Search, X } from 'lucide-react'
import { Dialog } from '../components/ui/Dialog'
import { IconButton } from '../components/ui/IconButton'
import { Input } from '../components/ui/Input'
import { matchItems, type FindItem } from './palette-search'
import './palette.css'

interface Props {
  items: FindItem[]
  close: () => void
}

function groupOf(items: FindItem[]) {
  const groups = new Map<string, FindItem[]>()
  for (const item of items) groups.set(item.group, [...(groups.get(item.group) ?? []), item])
  return [...groups]
}

export function Palette({ items, close }: Props) {
  const [query, setQuery] = useState('')
  const results = useMemo(() => matchItems(items, query), [items, query])
  const groups = groupOf(results)

  function resultButtons() {
    return Array.from(document.querySelectorAll<HTMLButtonElement>('.finder [data-result]:enabled'))
  }

  function move(event: KeyboardEvent<HTMLElement>, step: number) {
    event.preventDefault()
    const buttons = resultButtons()
    const current = buttons.indexOf(event.currentTarget as HTMLButtonElement)
    const next = current === -1 ? 0 : (current + step + buttons.length) % buttons.length
    buttons[next]?.focus()
  }

  function choose(item: FindItem) {
    close()
    item.run()
  }

  return (
    <Dialog label="Find a page" onClose={close} className="finder">
      <div className="finder-search">
        <Input
          icon={<Search size={19} />}
          type="search"
          id="finder-input"
          label="Find a page, task or action"
          placeholder="Find a page, task or action"
          layout="hiddenLabel"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') move(event, 1)
            if (event.key !== 'Enter') return
            const first = results.find((item) => !item.disabled)
            if (first) choose(first)
          }}
        />
        {query && (
          <IconButton label="Clear search" onClick={() => setQuery('')}>
            <X size={17} />
          </IconButton>
        )}
      </div>
      <div className="finder-results">
        {groups.map(([group, groupItems]) => (
          <section key={group} aria-label={group}>
            <h2 className="finder-group">{group}</h2>
            <ul>
              {groupItems.map((item) => {
                const Icon = item.icon
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-result
                      className="finder-row"
                      disabled={item.disabled}
                      onClick={() => choose(item)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowDown') move(event, 1)
                        if (event.key === 'ArrowUp') move(event, -1)
                      }}
                    >
                      <Icon size={18} aria-hidden="true" />
                      <span>
                        <span className="finder-label">{item.label}</span>
                        {item.detail && <small>{item.detail}</small>}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {results.length === 0 && (
          <p className="finder-empty">
            No matching commands or tasks.{' '}
            <button type="button" className="finder-clear" onClick={() => setQuery('')}>
              Clear search
            </button>
          </p>
        )}
      </div>
      <p className="finder-hint">↑ ↓ Choose · Enter Open · Esc Close</p>
    </Dialog>
  )
}
