import { Head, Link } from 'one'
import { link, page, text, title } from '../lib/styles'

export default function About() {
  return (
    <main style={page}>
      <Head>
        <title>About Notes</title>
      </Head>
      <h1 style={title}>About</h1>
      <p style={text}>Notes stay on this device.</p>
      <Link href="/" style={link}>All notes</Link>
    </main>
  )
}
