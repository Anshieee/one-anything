import { useSyncExternalStore } from 'react'

function subscribe(changed: () => void) {
  window.addEventListener('hashchange', changed)
  return () => window.removeEventListener('hashchange', changed)
}

/** The filter in the address, such as "/active" for "#/active". The original keeps it there too. */
export function useFilter() {
  return useSyncExternalStore(subscribe, () => window.location.hash.slice(1) || '/', () => '/')
}
