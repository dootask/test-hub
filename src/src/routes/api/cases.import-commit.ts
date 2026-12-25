import { createFileRoute } from '@tanstack/react-router'
import { handleCaseImportCommit } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/cases/import-commit')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) =>
        handleCaseImportCommit(request),
    },
  },
})
