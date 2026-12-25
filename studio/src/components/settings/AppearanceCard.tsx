import { Check, Droplet, RotateCcw, Wind } from 'lucide-react'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Switch } from '../ui/Switch'
import { ThemePreview } from './ThemePreview'
import { schemes, type AppearanceControls } from './useAppearance'

export function AppearanceCard({ appearance }: { appearance: AppearanceControls }) {
  return (
    <Card className="appearance-card">
      <header>
        <h2>Appearance</h2>
        <Button
          variant="link"
          aria-label="Reset appearance"
          onClick={appearance.reset}
          disabled={!appearance.changed}
        >
          <RotateCcw size={15} /> Reset
        </Button>
      </header>
      <fieldset className="color-schemes">
        <legend className="sr-only">Color theme</legend>
        {schemes.map((scheme) => (
          <label key={scheme}>
            <input
              type="radio"
              name="color-theme"
              value={scheme}
              checked={scheme === appearance.scheme}
              onChange={() => appearance.setScheme(scheme)}
            />
            <ThemePreview scheme={scheme} />
            <span className="theme-label">
              {scheme} {scheme === appearance.scheme && <Check size={16} strokeWidth={2.5} />}
            </span>
          </label>
        ))}
      </fieldset>
      <Switch
        label="Reduce transparency"
        icon={<Droplet size={19} />}
        help="Use solid menus and controls."
        checked={appearance.solid}
        onChange={appearance.setSolid}
      />
      <Switch
        label="Reduce motion"
        icon={<Wind size={19} />}
        help={appearance.systemMotion ? "Turned on by your computer's settings." : 'Skip animations and transitions.'}
        checked={appearance.reduceMotion}
        disabled={appearance.systemMotion}
        onChange={appearance.setMotion}
      />
    </Card>
  )
}
