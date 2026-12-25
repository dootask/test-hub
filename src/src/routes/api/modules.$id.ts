import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteModule,
  handleUpdateModule,
} from '#/lib/handlers/testhub'

export const Route = createFileRoute('/api/modules/$id')({
  server: {
    handlers: {
      PATCH: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleUpdateModule(request, params.id),
      DELETE: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleDeleteModule(request, params.id),
    },
  },
})
