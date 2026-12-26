import { Link } from 'expo-router'
import Head from 'expo-router/head'
import { Text, View } from 'react-native'

export default function NotFound() {
  return (
    <View role="main" style={{ gap: 14, padding: 24, maxWidth: 560, width: '100%', marginHorizontal: 'auto' }}>
      <Head>
        <title>Not found</title>
      </Head>
      <Text role="heading" aria-level={1} style={{ fontSize: 32, fontWeight: '700' }}>Nothing here</Text>
      <Link href="/" style={{ fontSize: 17, color: '#2456c5' }}>All notes</Link>
    </View>
  )
}
