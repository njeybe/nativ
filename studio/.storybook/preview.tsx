import type { Preview } from '@storybook/react-vite'
import '../src/styles/index.css'
import './preview.css'

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Color scheme',
      toolbar: { icon: 'paintbrush', items: ['dark', 'light'], dynamicTitle: true },
    },
    material: {
      description: 'Navigation and controls',
      toolbar: { icon: 'contrast', items: ['glass', 'solid'], dynamicTitle: true },
    },
  },
  initialGlobals: { theme: 'dark', material: 'glass' },
  parameters: {
    layout: 'fullscreen',
    options: { storySort: { order: ['Foundations', 'Controls', 'Feedback', 'Overlays', 'Studio'] } },
  },
  decorators: [
    (Story, { globals, parameters, title, name }) => (
      <div className={`catalog theme ${globals.theme} ${globals.material === 'solid' ? 'solid' : ''}`}>
        <main>
          <header>
            <small>{title.split('/').at(-1)}</small>
            <h1>{name}</h1>
            {parameters.guide && <p>{parameters.guide}</p>}
          </header>
          <div className="examples">
            <Story />
          </div>
        </main>
      </div>
    ),
  ],
}

export default preview
