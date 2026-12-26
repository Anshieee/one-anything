import { Link } from 'expo-router'
import Head from 'expo-router/head'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useNotes } from '@/lib/notes'

export default function Home() {
  const { notes, save } = useNotes()
  const [text, setText] = useState('')

  function add() {
    if (!notes || !text.trim()) return
    save([...notes, { id: String(notes.length + 1), text: text.trim(), done: false }])
    setText('')
  }

  const left = notes?.filter((note) => !note.done).length ?? 0
  return (
    <View role="main" style={styles.page}>
      <Head>
        <title>Notes</title>
        <meta name="description" content="A short list of things to do." />
      </Head>
      <Text role="heading" aria-level={1} style={styles.title}>Notes</Text>
      {notes && <Text style={styles.quiet}>{left === 1 ? '1 thing left' : `${left} things left`}</Text>}
      {notes?.map((note) => (
        <View key={note.id} style={styles.row}>
          <Pressable
            role="checkbox"
            aria-checked={note.done}
            aria-label={`Done: ${note.text}`}
            onPress={() => save(notes.map((other) => (other.id === note.id ? { ...other, done: !other.done } : other)))}
            style={[styles.box, note.done && styles.boxDone]}
          />
          <Link href={`/note/${note.id}`} style={styles.link}>{note.text}</Link>
        </View>
      ))}
      <View style={styles.row}>
        <TextInput aria-label="New note" value={text} onChangeText={setText} onSubmitEditing={add} style={styles.input} />
        <Pressable role="button" onPress={add} disabled={!text.trim()} style={styles.button}>
          <Text style={styles.buttonText}>Add</Text>
        </Pressable>
      </View>
      <Link href="/about" style={styles.link}>About</Link>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, gap: 14, padding: 24, maxWidth: 560, width: '100%', marginHorizontal: 'auto' },
  title: { fontSize: 32, fontWeight: '700' },
  quiet: { color: '#5c6570' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: '#2456c5' },
  boxDone: { backgroundColor: '#2456c5' },
  link: { fontSize: 17, color: '#2456c5' },
  input: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: '#8a94a0', borderRadius: 8, padding: 10, fontSize: 17 },
  button: { backgroundColor: '#2456c5', borderRadius: 8, paddingVertical: 11, paddingHorizontal: 18 },
  buttonText: { color: '#fff', fontSize: 17 },
})
