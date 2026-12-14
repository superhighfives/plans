import { isNotFound, isRedirect } from '@tanstack/react-router'
import { createMiddleware } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { getDb } from '~/db'
import { getEnv } from '~/env'
import { loadSessionUser } from './sessions.server'

/**
 * Enforces a valid session and loads the app user. Attach to every server
 * function that touches private data — route guards are UX only, not the data
 * boundary (the RPC endpoint is reachable directly).
 *
 * The server sends a thrown error's message to the browser. So any error
 * other than "not found", a redirect, or UNAUTHENTICATED is logged here and
 * replaced with a generic one, to keep GitHub, D1, and library details private.
 */
export const authMiddleware = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    try {
      const user = await loadSessionUser(
        getDb(),
        getEnv(),
        getRequest().headers.get('cookie'),
      )
      if (!user) throw new Error('UNAUTHENTICATED')
      return await next({ context: { user } })
    } catch (err) {
      if (isNotFound(err) || isRedirect(err)) throw err
      if (err instanceof Error && err.message === 'UNAUTHENTICATED') throw err
      console.error('Server function failed:', err)
      throw new Error('Something went wrong. Try again.')
    }
  },
)
