import { and, eq, inArray } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { Db } from '~/db'
import type { User } from '~/db/schema'
import { installations, userInstallations, userRepos, users } from '~/db/schema'
import { newId } from '~/lib/crypto'
import type { GitHubUser, UserAccess } from '~/lib/github/oauth'

/**
 * D1 caps bound parameters at 100 per query. A `user_repos` row binds three
 * and a `user_installations` row binds two (`created_at` uses its default), so
 * 30 rows per insert stays under the cap for both.
 */
const INSERT_CHUNK = 30

/** Insert or update the app user for a GitHub account. */
export async function upsertUser(db: Db, ghUser: GitHubUser): Promise<User> {
  const [user] = await db
    .insert(users)
    .values({
      id: newId(),
      githubUserId: ghUser.id,
      login: ghUser.login,
      name: ghUser.name,
      avatarUrl: ghUser.avatar_url,
    })
    .onConflictDoUpdate({
      target: users.githubUserId,
      set: {
        login: ghUser.login,
        name: ghUser.name,
        avatarUrl: ghUser.avatar_url,
        updatedAt: Date.now(),
      },
    })
    .returning()

  if (!user) throw new Error('Failed to upsert user')
  return user
}

/**
 * Replace a user's installation and repo links with what GitHub reports now.
 * Called at sign-in and again by the periodic session re-sync, so access that
 * GitHub removes is removed here too.
 *
 * The delete and the inserts run in one D1 batch, which is atomic: a request
 * that runs during the re-sync sees the old links or the new ones, never none.
 */
export async function syncUserAccess(
  db: Db,
  userId: string,
  access: UserAccess,
): Promise<void> {
  const nowMs = Date.now()

  // Installation rows are shared by all users, so upsert them outside the
  // batch. An installation that GitHub stops listing keeps its row; only this
  // user's link to it goes away.
  const installationLinks: { userId: string; installationId: string }[] = []
  const repoLinks: {
    userId: string
    installationId: string
    githubRepoId: number
  }[] = []
  for (const inst of access.installations) {
    if (!inst.account) continue
    const suspendedAt = inst.suspended_at ? Date.parse(inst.suspended_at) : null
    const [row] = await db
      .insert(installations)
      .values({
        id: newId(),
        githubInstallationId: inst.id,
        accountLogin: inst.account.login,
        accountType: inst.account.type,
        accountAvatarUrl: inst.account.avatar_url,
        suspendedAt,
      })
      .onConflictDoUpdate({
        target: installations.githubInstallationId,
        set: {
          accountLogin: inst.account.login,
          accountType: inst.account.type,
          accountAvatarUrl: inst.account.avatar_url,
          suspendedAt,
          updatedAt: nowMs,
        },
      })
      .returning({ id: installations.id })
    if (!row) continue
    installationLinks.push({ userId, installationId: row.id })
    for (const githubRepoId of access.repoIdsByInstallation.get(inst.id) ??
      []) {
      repoLinks.push({ userId, installationId: row.id, githubRepoId })
    }
  }

  const statements: [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]] = [
    db.delete(userInstallations).where(eq(userInstallations.userId, userId)),
    db.delete(userRepos).where(eq(userRepos.userId, userId)),
  ]
  for (let i = 0; i < installationLinks.length; i += INSERT_CHUNK) {
    statements.push(
      db
        .insert(userInstallations)
        .values(installationLinks.slice(i, i + INSERT_CHUNK))
        .onConflictDoNothing(),
    )
  }
  for (let i = 0; i < repoLinks.length; i += INSERT_CHUNK) {
    statements.push(
      db
        .insert(userRepos)
        .values(repoLinks.slice(i, i + INSERT_CHUNK))
        .onConflictDoNothing(),
    )
  }
  await db.batch(statements)
}

/** Load an app user by id. */
export async function getUserById(db: Db, id: string): Promise<User | null> {
  const row = await db.query.users.findFirst({ where: eq(users.id, id) })
  return row ?? null
}

/** The installation ids a user may access. */
export async function getUserInstallationIds(
  db: Db,
  userId: string,
): Promise<string[]> {
  const rows = await db
    .select({ installationId: userInstallations.installationId })
    .from(userInstallations)
    .where(eq(userInstallations.userId, userId))
  return rows.map((r) => r.installationId)
}

/** Assert (and return) that a user is linked to a given installation. */
export async function assertUserInstallation(
  db: Db,
  userId: string,
  installationId: string,
): Promise<boolean> {
  const row = await db
    .select({ userId: userInstallations.userId })
    .from(userInstallations)
    .where(
      and(
        eq(userInstallations.userId, userId),
        eq(userInstallations.installationId, installationId),
      ),
    )
    .limit(1)
  return row.length > 0
}

/** Filter a set of installation ids to those the user can access. */
export async function filterAccessibleInstallations(
  db: Db,
  userId: string,
  installationIds: string[],
): Promise<Set<string>> {
  if (installationIds.length === 0) return new Set()
  const rows = await db
    .select({ installationId: userInstallations.installationId })
    .from(userInstallations)
    .where(
      and(
        eq(userInstallations.userId, userId),
        inArray(userInstallations.installationId, installationIds),
      ),
    )
  return new Set(rows.map((r) => r.installationId))
}
