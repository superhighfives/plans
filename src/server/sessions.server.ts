import { and, eq, lte } from 'drizzle-orm'
import type { Db } from '~/db'
import type { Session, User } from '~/db/schema'
import { sessions } from '~/db/schema'
import type { AppEnv } from '~/env'
import { decryptSecret, encryptSecret, randomToken } from '~/lib/crypto'
import { GitHubError } from '~/lib/github/client'
import {
  fetchUserAccess,
  refreshUserToken,
  type UserTokenSet,
} from '~/lib/github/oauth'
import { readSessionId, SESSION_MAX_AGE_SEC } from './session'
import { getUserById, syncUserAccess } from './users.server'

/**
 * How stale a user's repo access may get. Once an hour, the next request in
 * the session asks GitHub again what the user can reach, so access that is
 * removed on GitHub is removed here within the hour.
 */
const SYNC_INTERVAL_MS = 60 * 60 * 1000

/** After a transient GitHub failure, try the re-sync again this much later. */
const SYNC_RETRY_MS = 5 * 60 * 1000

/** Refresh an access token this long before GitHub says it expires. */
const TOKEN_EXPIRY_MARGIN_MS = 60 * 1000

/** Start a session for a user who just signed in. Returns the session id. */
export async function createSession(
  db: Db,
  env: AppEnv,
  userId: string,
  tokens: UserTokenSet,
): Promise<string> {
  const id = randomToken(32)
  const now = Date.now()
  // Expired sessions are otherwise deleted only when used again; clear them
  // here so the table doesn't grow without bound.
  await db.delete(sessions).where(lte(sessions.expiresAt, now))
  await db.insert(sessions).values({
    id,
    userId,
    ...(await encryptTokens(env, tokens)),
    syncedAt: now,
    expiresAt: now + SESSION_MAX_AGE_SEC * 1000,
  })
  return id
}

/** End a session. Unknown ids are ignored. */
export async function deleteSession(db: Db, id: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, id))
}

/**
 * The signed-in user for a request, or null. Re-syncs the user's repo access
 * when it is older than `SYNC_INTERVAL_MS`, and ends the session if GitHub no
 * longer accepts the user's token.
 */
export async function loadSessionUser(
  db: Db,
  env: AppEnv,
  cookieHeader: string | null | undefined,
): Promise<User | null> {
  const id = await readSessionId(env, cookieHeader)
  if (!id) return null

  const session = await db.query.sessions.findFirst({
    where: eq(sessions.id, id),
  })
  if (!session) return null
  if (session.expiresAt <= Date.now()) {
    await deleteSession(db, id)
    return null
  }

  if (session.syncedAt <= Date.now() - SYNC_INTERVAL_MS) {
    const alive = await resyncSession(db, env, session)
    if (!alive) return null
  }

  return getUserById(db, session.userId)
}

/**
 * Re-sync one session's access. Returns false when the session was ended.
 *
 * A page load fires several server functions at once, and each would start a
 * re-sync. Only the request that moves `synced_at` forward does the work.
 * This matters for refresh: GitHub rotates the refresh token on each use, so a
 * second refresh with the old token would fail and end the session.
 */
async function resyncSession(
  db: Db,
  env: AppEnv,
  session: Session,
): Promise<boolean> {
  const now = Date.now()
  const claimed = await db
    .update(sessions)
    .set({ syncedAt: now })
    .where(
      and(eq(sessions.id, session.id), eq(sessions.syncedAt, session.syncedAt)),
    )
    .returning({ id: sessions.id })
  // Another request is re-syncing. Go on with the current snapshot: it is at
  // most one sync old. If that sync ends the session, this one request still
  // completes, and the next one is signed out.
  if (claimed.length === 0) return true

  try {
    const token = await currentAccessToken(db, env, session)
    if (!token) {
      await deleteSession(db, session.id)
      return false
    }
    const access = await fetchUserAccess(token)
    await syncUserAccess(db, session.userId, access)
    return true
  } catch (err) {
    // 401: GitHub revoked the token (the user removed the App's
    // authorization, or GitHub expired it). 400 from a refresh: the refresh
    // token is no longer valid. Either way the user must sign in again.
    if (
      err instanceof GitHubError &&
      (err.status === 401 || err.status === 400)
    ) {
      await deleteSession(db, session.id)
      return false
    }
    // Anything else (GitHub down, rate limit) is transient: keep the current
    // access and try again soon, rather than signing the user out.
    console.error('Session re-sync failed:', err)
    await db
      .update(sessions)
      .set({ syncedAt: now - SYNC_INTERVAL_MS + SYNC_RETRY_MS })
      .where(eq(sessions.id, session.id))
    return true
  }
}

/**
 * A usable GitHub access token for the session, refreshing it if it is about
 * to expire. Null when it has expired and cannot be refreshed.
 */
async function currentAccessToken(
  db: Db,
  env: AppEnv,
  session: Session,
): Promise<string | null> {
  const now = Date.now()
  const expired =
    session.tokenExpiresAt != null &&
    session.tokenExpiresAt - TOKEN_EXPIRY_MARGIN_MS <= now
  if (!expired) {
    return decryptSecret(env.TOKEN_ENCRYPTION_KEY, session.tokenCiphertext)
  }

  const canRefresh =
    session.refreshTokenCiphertext != null &&
    (session.refreshTokenExpiresAt == null ||
      session.refreshTokenExpiresAt > now)
  if (!canRefresh || !session.refreshTokenCiphertext) return null

  const refreshToken = await decryptSecret(
    env.TOKEN_ENCRYPTION_KEY,
    session.refreshTokenCiphertext,
  )
  const tokens = await refreshUserToken(env, refreshToken)
  await db
    .update(sessions)
    .set(await encryptTokens(env, tokens))
    .where(eq(sessions.id, session.id))
  return tokens.accessToken
}

async function encryptTokens(env: AppEnv, tokens: UserTokenSet) {
  return {
    tokenCiphertext: await encryptSecret(
      env.TOKEN_ENCRYPTION_KEY,
      tokens.accessToken,
    ),
    tokenExpiresAt: tokens.accessTokenExpiresAt,
    refreshTokenCiphertext: tokens.refreshToken
      ? await encryptSecret(env.TOKEN_ENCRYPTION_KEY, tokens.refreshToken)
      : null,
    refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
  }
}
