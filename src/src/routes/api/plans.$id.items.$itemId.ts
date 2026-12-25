import { createFileRoute } from '@tanstack/react-router'
import { handleUpdatePlanItem } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/plans/$id/items/$itemId')({
  server: {
    handlers: {
      PATCH: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string; itemId: string }
      }) => handleUpdatePlanItem(request, params.id, params.itemId),
    },
  },
})
