import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { Skeleton } from './components/ui/Skeleton'
import './styles/index.css'

const LiveStudio = lazy(() => import('./live/LiveStudio'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<Skeleton label="Opening Studio" />}>
      <LiveStudio />
    </Suspense>
  </StrictMode>,
)
