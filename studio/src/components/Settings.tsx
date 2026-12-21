import type { ReactNode } from 'react'
import { Moon, Droplet, X } from 'lucide-react'
import { Dialog } from './ui/Dialog'
import { IconButton } from './ui/IconButton'
import { Switch } from './ui/Switch'
import { DemoStateSelect, type DemoControls } from './settings/DemoStateSelect'

interface Props {
  demo?: DemoControls
  children?: ReactNode
  solid: boolean
  dark: boolean
  toggleGlass: (solid: boolean) => void
  toggleTheme: (dark: boolean) => void
  close: () => void
}
export function Settings({ demo, children, dark, solid, toggleGlass, toggleTheme, close }: Props) {
  return (
    <Dialog className="settings" label="Studio preferences" onClose={close}>
      <div>
        <header>
          <h2>Studio</h2>
          <IconButton label="Close preferences" onClick={close}>
            <X size={17} />
          </IconButton>
        </header>
        <Switch
          label="Reduce transparency"
          icon={<Droplet size={18} />}
          checked={solid}
          onChange={toggleGlass}
        />
        <Switch label="Dark mode" icon={<Moon size={18} />} checked={dark} onChange={toggleTheme} />
        {demo && (
          <>
            <DemoStateSelect {...demo} />
            <small>Sample release. Your choices stay on this device.</small>
            <small>For a live project, open the private address shown by the Studio host.</small>
          </>
        )}
        {children}
      </div>
    </Dialog>
  )
}
