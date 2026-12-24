import { defineConfig } from 'vite'

// @ts-expect-error Server middleware is written in Node ES modules.
import { localPanel } from '../../platform/local-panel.mjs'
export default defineConfig({
  envPrefix: ['VITE_ENVIRONMENT'],
  plugins: [
    {
      name: 'beautyos-local-directory',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use(localPanel(process.env))
      },
    },
  ],
  // Expo needs a different React patch. Keep web dependencies on the admin copy.
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
})
