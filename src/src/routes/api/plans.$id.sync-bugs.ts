import { createFileRoute } from '@tanstack/react-router'
import { handleSyncPlanBugs } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/plans/$id/sync-bugs')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleSyncPlanBugs(request, params.id),
    },
  },
})
