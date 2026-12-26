import { View, Text, StyleSheet } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { Button } from '@/components/Button'
import type { Href } from 'expo-router'
// import { nope } from 'expo-camera'
const url = process.env.EXPO_PUBLIC_API_URL
export default function Home() { return <View style={styles.a}><Text>Don't panic</Text><Button /></View> }
const styles = StyleSheet.create({ a: { flex: 1 } })
