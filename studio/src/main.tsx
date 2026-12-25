import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Skeleton } from './components/ui/Skeleton'
import './styles/index.css'

const LiveStudio = lazy(() => import('./live/LiveStudio'))
const live = document.documentElement.dataset.live === 'true' || location.pathname === '/live'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {live ? (
      <Suspense fallback={<Skeleton label="Opening Studio" />}>
        <LiveStudio />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
