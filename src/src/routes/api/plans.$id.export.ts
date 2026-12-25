import { createFileRoute } from '@tanstack/react-router'
import { handleExportPlanReport } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/plans/$id/export')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleExportPlanReport(request, params.id),
    },
  },
})
