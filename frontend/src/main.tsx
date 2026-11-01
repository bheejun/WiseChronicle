import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import Auth from './Auth'
import { Toaster } from '@/components/ui/sonner'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './ui.css'
import './lib/theme'

const client = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } })
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><QueryClientProvider client={client}><Auth><App /></Auth><Toaster position="top-center" /></QueryClientProvider></React.StrictMode>,
)
