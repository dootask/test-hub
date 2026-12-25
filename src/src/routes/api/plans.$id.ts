import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeletePlan,
  handleGetPlan,
  handleUpdatePlan,
} from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/plans/$id')({
  server: {
    handlers: {
      GET: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleGetPlan(request, params.id),
      PATCH: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleUpdatePlan(request, params.id),
      DELETE: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleDeletePlan(request, params.id),
    },
  },
})
