import { createRouter, useRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  return createRouter({
    routeTree,
    defaultPreload: 'intent',
    // Serve cached loader data instantly on revisit; revalidate in the
    // background (surfaced by the spinner on each page's refresh button).
    defaultStaleTime: 60_000,
    scrollRestoration: true,
    defaultNotFoundComponent: NotFound,
    defaultErrorComponent: ErrorPage,
  })
}

/**
 * Shown when a route fails to load. It never renders the error's message:
 * TanStack's default error component puts it in the page, and it could carry
 * GitHub or D1 details. The server logs the real error.
 */
function ErrorPage() {
  const router = useRouter()
  return (
    <div className="empty">
      <h2>Something went wrong</h2>
      <p>This page couldn’t load. Try again in a moment.</p>
      <button
        type="button"
        className="btn btn--ghost"
        onClick={() => router.invalidate()}
      >
        Try again
      </button>
    </div>
  )
}

function NotFound() {
  return (
    <div className="empty">
      <h2>Not found</h2>
      <p>
        That page, repo, or plan doesn’t exist — or you don’t have access to it.
      </p>
      <a href="/">Back to dashboard</a>
    </div>
  )
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
