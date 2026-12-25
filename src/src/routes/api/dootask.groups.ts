import { createFileRoute } from '@tanstack/react-router'
import { handleListDooTaskGroups } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/dootask/groups')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) =>
        handleListDooTaskGroups(request),
    },
  },
})
