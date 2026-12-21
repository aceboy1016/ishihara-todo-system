import { CloudBrief } from './components/layout/CloudSync'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/mobile.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(location.search).get('view')==='brief'?<CloudBrief />:<App />}
  </StrictMode>,
)
