import { defineConfig } from 'vite'

// Expo and the web renderer require different React patch versions. Keep every
// web dependency, including react-dom and the icon library, on the admin copy.
// @ts-expect-error Node middleware is also used by the Vercel Functions.
import { handler } from '../../platform/http.mjs'
export default defineConfig({
  envPrefix: ['VITE_ENVIRONMENT'],
  plugins: [
    {
      name: 'beautyos-local-directory',
      apply: 'serve',
      configureServer(server) {
        const route = handler({ ...process.env, SHOP_ENV: 'local' })
        server.middlewares.use((req, res, next) =>
          req.url?.startsWith('/api/') ? route(req, res) : next(),
        )
      },
    },
  ],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
})
