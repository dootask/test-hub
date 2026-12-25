import { createFileRoute } from '@tanstack/react-router'
import { handleDuplicateCase } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/cases/$id/duplicate')({
  server: {
    handlers: {
      POST: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleDuplicateCase(request, params.id),
    },
  },
})
