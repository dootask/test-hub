import { createFileRoute } from '@tanstack/react-router'
import { handleNotifyPlanReport } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/plans/$id/notify')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleNotifyPlanReport(request, params.id),
    },
  },
})
