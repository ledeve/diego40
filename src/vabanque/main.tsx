import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/global.css'
import './vabanque.css'
import VaBanque from './VaBanque'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <VaBanque />
  </StrictMode>
)
