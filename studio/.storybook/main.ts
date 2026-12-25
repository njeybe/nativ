import type { StorybookConfig } from '@storybook/react-vite'

const config: StorybookConfig = {
  stories: ['../stories/**/*.stories.tsx'],
  framework: {
    name: '@storybook/react-vite',
    // The Studio Vite config registers the production service worker.
    options: { builder: { viteConfigPath: null }, strictMode: true },
  },
  core: { disableTelemetry: true },
  // TypeScript 7 has no compiler API for automatic prop extraction.
  features: { docgenServer: false },
  typescript: { reactDocgen: false },
  staticDirs: [],
  viteFinal: (config) => ({ ...config, publicDir: false }),
}

export default config
