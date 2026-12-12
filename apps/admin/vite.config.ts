import { defineConfig } from 'vite'

// Expo and the web renderer require different React patch versions. Keep every
// web dependency, including react-dom and the icon library, on the admin copy.
export default defineConfig({
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { port: 5173, strictPort: true },
})
