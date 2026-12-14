import type { AppEnv } from '~/env'
import { GitHubError, githubPaginate } from './client'

export interface GitHubUser {
  id: number
  login: string
  name: string | null
  avatar_url: string
}

export interface UserInstallation {
  id: number
  account: {
    login: string
    type: string // 'User' | 'Organization'
    avatar_url: string
  } | null
  suspended_at: string | null
}

/** Build the GitHub App user-authorization URL (user-to-server login). */
export function buildAuthorizeUrl(env: AppEnv, state: string): string {
  const params = new URLSearchParams({
    client_id: env.GITHUB_APP_CLIENT_ID,
    redirect_uri: `${env.APP_URL}/api/auth/github/callback`,
    state,
  })
  return `https://github.com/login/oauth/authorize?${params.toString()}`
}

/**
 * A GitHub App user token. When the App has "Expire user authorization
 * tokens" on (GitHub's default), the access token lasts 8 hours and comes
 * with a refresh token. When it is off, both expiry fields and the refresh
 * token are null and the access token lasts until revoked.
 */
export interface UserTokenSet {
  accessToken: string
  /** Unix ms, or null when the token does not expire. */
  accessTokenExpiresAt: number | null
  refreshToken: string | null
  /** Unix ms, or null when there is no refresh token. */
  refreshTokenExpiresAt: number | null
}

/** The settings the token endpoints need. */
type OAuthEnv = Pick<
  AppEnv,
  'GITHUB_APP_CLIENT_ID' | 'GITHUB_APP_CLIENT_SECRET' | 'APP_URL'
>

/** Exchange an authorization code for a user token set. */
export async function exchangeCodeForToken(
  env: OAuthEnv,
  code: string,
): Promise<UserTokenSet> {
  return requestUserToken(env, {
    code,
    redirect_uri: `${env.APP_URL}/api/auth/github/callback`,
  })
}

/**
 * Trade a refresh token for a new token set. GitHub rotates the refresh token
 * on each use, so the caller must store the returned one.
 */
export async function refreshUserToken(
  env: OAuthEnv,
  refreshToken: string,
): Promise<UserTokenSet> {
  return requestUserToken(env, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  })
}

async function requestUserToken(
  env: OAuthEnv,
  params: Record<string, string>,
): Promise<UserTokenSet> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'plans',
    },
    body: JSON.stringify({
      client_id: env.GITHUB_APP_CLIENT_ID,
      client_secret: env.GITHUB_APP_CLIENT_SECRET,
      ...params,
    }),
  })
  if (!res.ok) {
    throw new GitHubError('Failed to request a user token', res.status)
  }
  // GitHub reports a bad code or refresh token as a 200 with an `error` field.
  const json = (await res.json()) as {
    access_token?: string
    expires_in?: number
    refresh_token?: string
    refresh_token_expires_in?: number
    error?: string
    error_description?: string
  }
  if (!json.access_token) {
    throw new GitHubError(
      json.error_description ?? json.error ?? 'No access token returned',
      400,
    )
  }
  const now = Date.now()
  return {
    accessToken: json.access_token,
    accessTokenExpiresAt: json.expires_in ? now + json.expires_in * 1000 : null,
    refreshToken: json.refresh_token ?? null,
    refreshTokenExpiresAt: json.refresh_token_expires_in
      ? now + json.refresh_token_expires_in * 1000
      : null,
  }
}

/** Identify the logged-in user from their access token. */
export async function fetchAuthedUser(token: string): Promise<GitHubUser> {
  const res = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'plans',
    },
  })
  if (!res.ok) throw new GitHubError('Failed to fetch GitHub user', res.status)
  return (await res.json()) as GitHubUser
}

/**
 * The GitHub ids of the repos in an installation that this user can access.
 * This is narrower than the installation: an org installation can hold repos
 * the user cannot see.
 */
export async function fetchUserInstallationRepoIds(
  token: string,
  installationId: number,
): Promise<number[]> {
  const repos = await githubPaginate<{ id: number }>(
    `/user/installations/${installationId}/repositories`,
    { token, arrayKey: 'repositories' },
  )
  return repos.map((r) => r.id)
}

/** List the App installations this user can access (their own + orgs). */
export async function fetchUserInstallations(
  token: string,
): Promise<UserInstallation[]> {
  return githubPaginate<UserInstallation>('/user/installations', {
    token,
    arrayKey: 'installations',
  })
}

/** What a user can reach through the App, as GitHub reports it now. */
export interface UserAccess {
  installations: UserInstallation[]
  /** GitHub installation id → GitHub ids of the repos the user can access. */
  repoIdsByInstallation: Map<number, number[]>
}

/**
 * Read the installations and repos a user can access. A failed lookup throws:
 * a partial list would hide repos (or, on re-sync, drop access) without saying
 * so. Suspended installations get no repos, because the App cannot read them.
 */
export async function fetchUserAccess(token: string): Promise<UserAccess> {
  const installations = await fetchUserInstallations(token)
  const repoIdsByInstallation = new Map(
    await Promise.all(
      installations.map(
        async (inst) =>
          [
            inst.id,
            inst.suspended_at
              ? []
              : await fetchUserInstallationRepoIds(token, inst.id),
          ] as const,
      ),
    ),
  )
  return { installations, repoIdsByInstallation }
}
