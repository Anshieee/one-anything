import * as Clipboard from 'expo-clipboard'
import { Link, useLocalSearchParams } from 'expo-router'
import Head from 'expo-router/head'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useNotes } from '@/lib/notes'

export function generateStaticParams() {
  return [{ id: '1' }, { id: '2' }]
}

export default function NoteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { notes } = useNotes()
  const [copied, setCopied] = useState(false)
  const note = notes?.find((other) => other.id === id)

  async function copy() {
    if (!note) return
    await Clipboard.setStringAsync(note.text)
    setCopied(true)
  }

  return (
    <View role="main" style={styles.page}>
      <Head>
        <title>{`Note ${id}`}</title>
      </Head>
      {notes && <Text role="heading" aria-level={1} style={styles.title}>{note ? note.text : 'No such note'}</Text>}
      {note && <Text>{note.done ? 'Done' : 'Not done yet'}</Text>}
      {note && (
        <Pressable role="button" onPress={copy} style={styles.button}>
          <Text style={styles.buttonText}>{copied ? 'Copied' : 'Copy text'}</Text>
        </Pressable>
      )}
      <Link href="/" style={styles.link}>All notes</Link>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, gap: 14, padding: 24, maxWidth: 560, width: '100%', marginHorizontal: 'auto', alignItems: 'flex-start' },
  title: { fontSize: 32, fontWeight: '700' },
  link: { fontSize: 17, color: '#2456c5' },
  button: { backgroundColor: '#2456c5', borderRadius: 8, paddingVertical: 11, paddingHorizontal: 18 },
  buttonText: { color: '#fff', fontSize: 17 },
})
