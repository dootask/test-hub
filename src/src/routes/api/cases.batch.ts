import { createFileRoute } from '@tanstack/react-router'
import { handleBatchCases } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/cases/batch')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) => handleBatchCases(request),
    },
  },
})
