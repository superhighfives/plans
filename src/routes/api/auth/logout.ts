import { createFileRoute } from '@tanstack/react-router'
import { getDb } from '~/db'
import { getEnv } from '~/env'
import { buildSessionClearCookie, readSessionId } from '~/server/session'
import { deleteSession } from '~/server/sessions.server'

export const Route = createFileRoute('/api/auth/logout')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const env = getEnv()
        // Delete the row, not only the cookie, so a copy of the cookie stops
        // working too.
        const sid = await readSessionId(env, request.headers.get('cookie'))
        if (sid) await deleteSession(getDb(), sid)
        return new Response(null, {
          status: 302,
          headers: {
            Location: '/',
            'Set-Cookie': buildSessionClearCookie(env),
          },
        })
      },
    },
  },
})
