import { Search, X } from 'lucide-react'
import { GlassContainer } from './GlassContainer'
import { IconButton } from './IconButton'
import { Input } from './Input'

interface Props {
  label: string
  placeholder: string
  query: string
  setQuery: (query: string) => void
  shortcut?: string
}

export function DashboardSearch({ label, placeholder, query, setQuery, shortcut }: Props) {
  return (
    <GlassContainer className="dashboard-query">
      <Input
        icon={<Search size={18} />}
        type="search"
        id="find"
        label={label}
        placeholder={placeholder}
        layout="hiddenLabel"
        autoComplete="off"
        enterKeyHint="search"
        aria-keyshortcuts="Control+k Meta+k"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key !== 'Escape') return
          event.preventDefault()
          if (query) setQuery('')
          else event.currentTarget.blur()
        }}
      />
      {query ? (
        <IconButton
          label="Clear search"
          onClick={() => {
            setQuery('')
            document.getElementById('find')?.focus()
          }}
        >
          <X size={17} />
        </IconButton>
      ) : (
        shortcut && <kbd>{shortcut}</kbd>
      )}
    </GlassContainer>
  )
}
