import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteCase,
  handleGetCase,
  handleUpdateCase,
} from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/cases/$id')({
  server: {
    handlers: {
      GET: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleGetCase(request, params.id),
      PATCH: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleUpdateCase(request, params.id),
      DELETE: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleDeleteCase(request, params.id),
    },
  },
})
