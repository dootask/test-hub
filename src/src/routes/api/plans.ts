import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreatePlan,
  handleListPlans,
} from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/plans')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListPlans(request),
      POST: ({ request }: { request: Request }) => handleCreatePlan(request),
    },
  },
})
