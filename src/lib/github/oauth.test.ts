import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitHubError } from './client'
import { refreshUserToken } from './oauth'

const env = {
  GITHUB_APP_CLIENT_ID: 'id',
  GITHUB_APP_CLIENT_SECRET: 'secret',
  APP_URL: 'https://plans.test',
}

function mockFetch(body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('refreshUserToken', () => {
  it('returns the rotated tokens with absolute expiry times', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const fetch = mockFetch({
      access_token: 'new-access',
      expires_in: 28800,
      refresh_token: 'new-refresh',
      refresh_token_expires_in: 15897600,
    })
    const tokens = await refreshUserToken(env, 'old-refresh')
    expect(tokens).toEqual({
      accessToken: 'new-access',
      accessTokenExpiresAt: 1_000_000 + 28800 * 1000,
      refreshToken: 'new-refresh',
      refreshTokenExpiresAt: 1_000_000 + 15897600 * 1000,
    })
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))
    expect(body).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'old-refresh',
    })
  })

  it('reports a rejected refresh token as a 400', async () => {
    // GitHub answers a bad refresh token with 200 + `error`. The session
    // re-sync ends the session on a 400, so this must not look transient.
    mockFetch({ error: 'bad_refresh_token' })
    const err = await refreshUserToken(env, 'stale').catch((e) => e)
    expect(err).toBeInstanceOf(GitHubError)
    expect(err.status).toBe(400)
  })
})
