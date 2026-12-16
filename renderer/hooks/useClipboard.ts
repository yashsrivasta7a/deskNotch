import { useEffect, useState } from 'react'

/** Mirrors ClipItem in main/features/clipboard.ts. */
export interface ClipItem {
  id: string
  kind: 'text' | 'image'
  text?: string
  preview?: string
  file?: string
  at: number
}

/** The last five things copied (main keeps them, in memory only). */
export function useClipboard() {
  const [items, setItems] = useState<ClipItem[]>([])
  useEffect(() => {
    window.bridge
      ?.invoke<ClipItem[]>('clipboard:list')
      .then((list) => setItems(list ?? []))
      .catch(() => {})
    return window.bridge?.on<ClipItem[]>('clipboard:changed', (list) => setItems(list ?? []))
  }, [])
  return {
    items,
    copy: (id: string) => window.bridge?.invoke<boolean>('clipboard:copy', id),
    remove: (id: string) => void window.bridge?.invoke('clipboard:remove', id),
    clear: () => void window.bridge?.invoke('clipboard:clear'),
  }
}
