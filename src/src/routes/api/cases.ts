import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreateCase,
  handleListCases,
} from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/cases')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListCases(request),
      POST: ({ request }: { request: Request }) => handleCreateCase(request),
    },
  },
})
