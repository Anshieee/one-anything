import { One } from 'one'
import { useEffect, useState } from 'react'

export type Note = { id: string; text: string; done: boolean }

const KEY = 'notes'
const FIRST: Note[] = [
  { id: '1', text: 'Buy milk', done: false },
  { id: '2', text: 'Call the bank', done: true },
]

// Read after mounting: the pages are prerendered, where there is no storage.
export function useNotes() {
  const [notes, setNotes] = useState<Note[] | null>(null)
  useEffect(() => {
    const saved = One.Storage.getItem(KEY)
    setNotes(saved ? JSON.parse(saved) : FIRST)
  }, [])
  function save(next: Note[]) {
    setNotes(next)
    One.Storage.setItem(KEY, JSON.stringify(next))
  }
  return { notes, save }
}
