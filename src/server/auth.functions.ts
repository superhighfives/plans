import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { getDb } from '~/db'
import type { User } from '~/db/schema'
import { getEnv } from '~/env'
import { loadSessionUser } from './sessions.server'

export interface CurrentUser {
  id: string
  login: string
  name: string | null
  avatarUrl: string | null
}

/**
 * Return the logged-in user, or null. Safe to call from anywhere — it reads the
 * session cookie and never throws for anonymous visitors (the dashboard uses
 * this to render either the login CTA or the authed view).
 */
export const getCurrentUser = createServerFn({ method: 'GET' }).handler(
  async (): Promise<CurrentUser | null> => {
    let user: User | null
    try {
      user = await loadSessionUser(
        getDb(),
        getEnv(),
        getRequest().headers.get('cookie'),
      )
    } catch (err) {
      // Same rule as `authMiddleware`: log the cause, send a generic message.
      console.error('Loading the session failed:', err)
      throw new Error('Something went wrong. Try again.')
    }
    if (!user) return null

    return {
      id: user.id,
      login: user.login,
      name: user.name,
      avatarUrl: user.avatarUrl,
    }
  },
)
