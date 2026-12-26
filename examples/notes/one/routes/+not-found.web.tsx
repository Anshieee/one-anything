import { Head, Link } from 'one'
import { link, page, title } from '../lib/styles'

export default function NotFound() {
  return (
    <main style={page}>
      <Head>
        <title>Not found</title>
      </Head>
      <h1 style={title}>Nothing here</h1>
      <Link href="/" style={link}>All notes</Link>
    </main>
  )
}
