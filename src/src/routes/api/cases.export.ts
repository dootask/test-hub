import { createFileRoute } from '@tanstack/react-router'
import { handleExportCases } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/cases/export')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) => handleExportCases(request),
    },
  },
})
