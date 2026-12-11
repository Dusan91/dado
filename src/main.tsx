import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { App } from './App'
import { queryClient } from './queryClient'
import { readTheme } from './ThemePicker'
import './styles.css'

const root = document.getElementById('root')

if (!root) {
  throw new Error('Missing application root')
}

document.documentElement.dataset.theme = readTheme()
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
