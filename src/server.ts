import {
  createStartHandler,
  defaultStreamHandler,
} from '@tanstack/react-start/server'

const startHandler = createStartHandler(defaultStreamHandler)

/**
 * Content-Security-Policy for every page.
 *
 * - `script-src` keeps `'unsafe-inline'` because TanStack Start's SSR puts
 *   its state in inline scripts. It still blocks scripts from other origins.
 * - `img-src` allows only GitHub besides this origin. Plan bodies are
 *   markdown from repos and open PRs, so this stops an image in a plan from
 *   reporting each viewer's IP to an outside server.
 * - `frame-ancestors 'none'` stops other sites from framing the app.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://github.com https://*.githubusercontent.com",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

export default {
  async fetch(request: Request): Promise<Response> {
    const response = await startHandler(request)
    // Copy the response: headers on some responses (redirects) are immutable.
    const secured = new Response(response.body, response)
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      secured.headers.set(name, value)
    }
    if (new URL(request.url).protocol === 'https:') {
      secured.headers.set(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      )
    }
    return secured
  },
}
