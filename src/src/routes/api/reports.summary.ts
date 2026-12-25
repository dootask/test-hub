import { createFileRoute } from '@tanstack/react-router'
import { handleGetReportsSummary } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/reports/summary')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) =>
        handleGetReportsSummary(request),
    },
  },
})
