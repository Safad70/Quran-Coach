import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
// Qur'anic naskh faces, self-hosted (SIL OFL via @fontsource). Bundled by Vite
// instead of loaded from Google Fonts: no third party sees visitors' IPs (an
// unconsented disclosure of religious-practice data under GDPR Art. 9 — see LG
// München I, 3 O 17493/20), and first paint no longer waits on fonts.googleapis.com
// from regions where it is slow or blocked.
import '@fontsource/amiri-quran'
import '@fontsource/scheherazade-new/400.css'
import '@fontsource/scheherazade-new/600.css'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
