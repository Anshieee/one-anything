import Link from 'next/link'
import { z } from 'zod'
const key = process.env.NEXT_PUBLIC_SITE_KEY
export default function Page() { return <Link href="/blog">Blog</Link> }
