import { createFileRoute } from '@tanstack/react-router'
import { getDb } from '~/db'
import { getEnv } from '~/env'
import { timingSafeEqual } from '~/lib/crypto'
import {
  exchangeCodeForToken,
  fetchAuthedUser,
  fetchUserInstallationRepoIds,
  fetchUserInstallations,
} from '~/lib/github/oauth'
import {
  buildOAuthStateClearCookie,
  buildSessionSetCookie,
  readOAuthState,
} from '~/server/session'
import { upsertUserAndInstallations } from '~/server/users.server'

export const Route = createFileRoute('/api/auth/github/callback')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const env = getEnv()
        const url = new URL(request.url)
        const code = url.searchParams.get('code')
        const state = url.searchParams.get('state')

        // Verify the state cookie matches the returned state (CSRF defense).
        const expectedState = await readOAuthState(
          env,
          request.headers.get('cookie'),
        )
        if (
          !code ||
          !state ||
          !expectedState ||
          !timingSafeEqual(state, expectedState)
        ) {
          return redirectHome('/?error=oauth_state', env, /* clearState */ true)
        }

        try {
          const userToken = await exchangeCodeForToken(env, code)
          const [ghUser, ghInstallations] = await Promise.all([
            fetchAuthedUser(userToken),
            fetchUserInstallations(userToken),
          ])

          // A failed lookup throws and fails the login. Signing in with a
          // partial repo list would hide repos without saying so. Suspended
          // installations get no repos: the app cannot read them anyway.
          const repoIdsByInstallation = new Map(
            await Promise.all(
              ghInstallations.map(
                async (inst) =>
                  [
                    inst.id,
                    inst.suspended_at
                      ? []
                      : await fetchUserInstallationRepoIds(userToken, inst.id),
                  ] as const,
              ),
            ),
          )

          const db = getDb()
          const user = await upsertUserAndInstallations(
            db,
            ghUser,
            ghInstallations,
            repoIdsByInstallation,
          )

          const headers = new Headers({ Location: '/' })
          headers.append(
            'Set-Cookie',
            await buildSessionSetCookie(env, {
              uid: user.id,
              login: user.login,
              iat: Math.floor(Date.now() / 1000),
            }),
          )
          headers.append('Set-Cookie', buildOAuthStateClearCookie(env))
          return new Response(null, { status: 302, headers })
        } catch (err) {
          // Keep the user-facing failure generic (don't leak OAuth/DB details),
          // but log the real cause so a misconfiguration — bad client secret, DB
          // error — is visible in `wrangler tail` rather than silent in prod.
          console.error('OAuth callback failed:', err)
          return redirectHome('/?error=oauth_failed', env, true)
        }
      },
    },
  },
})

function redirectHome(
  location: string,
  env: ReturnType<typeof getEnv>,
  clearState: boolean,
): Response {
  const headers = new Headers({ Location: location })
  if (clearState) headers.append('Set-Cookie', buildOAuthStateClearCookie(env))
  return new Response(null, { status: 302, headers })
}
