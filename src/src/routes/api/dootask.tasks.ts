import { createFileRoute } from '@tanstack/react-router'
import { handleListDooTaskTasks } from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/dootask/tasks')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) =>
        handleListDooTaskTasks(request),
    },
  },
})
