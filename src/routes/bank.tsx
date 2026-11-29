import { createFileRoute } from '@tanstack/react-router'
import { getBankView } from '#/ui/bank.functions'
import { BankPage } from '#/ui/BankPage'

export const Route = createFileRoute('/bank')({
  head: () => ({
    meta: [{ title: 'Org Bank' }, { name: 'description', content: 'What the org bank holds, and where.' }, { name: 'robots', content: 'noindex' }],
  }),
  loader: () => getBankView(),
  component: BankRoute,
})

function BankRoute() {
  return <BankPage view={Route.useLoaderData()} />
}
