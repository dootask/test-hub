import { createFileRoute } from '@tanstack/react-router'
import { handleTogglePlanShare } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/plans/$id/share')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleTogglePlanShare(request, params.id),
    },
  },
})
