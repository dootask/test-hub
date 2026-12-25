import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreateModule,
  handleListModules,
} from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/modules')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListModules(request),
      POST: ({ request }: { request: Request }) => handleCreateModule(request),
    },
  },
})
