import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { appPaths } from './src/routes.ts'

function appShell(): Plugin {
  const publicFiles = [
    'favicon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest', 'mascot.svg', 'splash.svg',
    'startup-1170x2532.png', 'startup-2532x1170.png', 'startup-1536x2048.png', 'startup-2048x1536.png',
  ]

  return {
    name: 'dado-app-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      async handler(_, bundle) {
        const workerPath = new URL('./pwa/service-worker.js', import.meta.url)
        const worker = await readFile(workerPath, 'utf8')
        const contents = new Map<string, string | Uint8Array>()
        for (const output of Object.values(bundle)) {
          if (output.type === 'chunk') contents.set(output.fileName, output.code)
          else if (output.fileName === 'index.html' || /^assets\/.*\.(?:css|svg|png|jpe?g|webp|avif|woff2?)$/.test(output.fileName)) {
            contents.set(output.fileName, output.source)
          }
        }
        if (!contents.has('index.html')) this.error('Missing app shell HTML')
        for (const file of publicFiles) {
          contents.set(file, await readFile(new URL(`./public/${file}`, import.meta.url)))
        }
        const assets = [...contents.keys()].sort().map((file) => [
          `/${file}`,
          `sha384-${createHash('sha384').update(contents.get(file)!).digest('base64')}`,
        ])
        const manifest = { assets, routes: appPaths }
        const version = createHash('sha256').update(worker).update(JSON.stringify(manifest)).digest('hex')
        this.emitFile({
          type: 'asset',
          fileName: 'service-worker.js',
          source: `const build = ${JSON.stringify({ version, ...manifest })}\n${worker}`,
        })
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), appShell()],
  envPrefix: ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_PAIRING_URL', 'VITE_TURNSTILE_SITE_KEY', 'VITE_VAPID_PUBLIC_KEY'],
})
