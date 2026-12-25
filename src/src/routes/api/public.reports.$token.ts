import { createFileRoute } from '@tanstack/react-router'
import { handleGetPublicReport } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/public/reports/$token')({
  server: {
    handlers: {
      GET: ({ params }: { params: { token: string } }) =>
        handleGetPublicReport(params.token),
    },
  },
})
