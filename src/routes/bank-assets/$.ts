import { createFileRoute } from '@tanstack/react-router'
import { stat } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'
import { catalogueDir } from '#/server/catalogue.server'

const TYPES: Record<string, string> = { '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' }

/** Catalogue images: <DATA_DIR>/catalogue/{img,icons}/<file>. Read-only, no directory escapes. */
export const Route = createFileRoute('/bank-assets/$')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const rel = normalize(params._splat ?? '')
        const ext = rel.slice(rel.lastIndexOf('.')).toLowerCase()
        if (!/^(img|icons)[\\/][^\\/]+$/.test(rel) || !TYPES[ext]) return new Response('Not found', { status: 404 })
        const root = catalogueDir()
        const path = join(root, rel)
        if (!path.startsWith(root + sep)) return new Response('Not found', { status: 404 })
        const s = await stat(path).catch(() => null)
        if (!s?.isFile()) return new Response('Not found', { status: 404 })
        return new Response(Bun.file(path), {
          headers: {
            'content-type': TYPES[ext],
            'cache-control': 'public, max-age=86400',
            'x-content-type-options': 'nosniff',
            // SVGs come from the game files; never let one run script if opened directly.
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
          },
        })
      },
    },
  },
})
