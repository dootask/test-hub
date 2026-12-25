import { createFileRoute } from '@tanstack/react-router'
import { handleCaseTemplateDownload } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/cases/template')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) =>
        handleCaseTemplateDownload(request),
    },
  },
})
