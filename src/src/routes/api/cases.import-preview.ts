import { createFileRoute } from '@tanstack/react-router'
import { handleCaseImportPreview } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/cases/import-preview')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) =>
        handleCaseImportPreview(request),
    },
  },
})
