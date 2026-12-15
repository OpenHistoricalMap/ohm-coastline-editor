import { useSyncExternalStore } from 'react'

export interface ConfirmAsk {
  /** Set to let the user skip this question next time ("Don't ask again"). */
  key?: string
  title: string
  message: string
  ok?: string
  /** A third button between Cancel and OK. */
  alt?: string
  /** Rows shown under the message, each one a link (for example the relations involved). */
  items?: { label: string; href?: string; meta?: string }[]
  /** Short lines that say what each button does. */
  notes?: string[]
  danger?: boolean
}

export type ConfirmChoice = 'ok' | 'alt' | 'cancel'

interface Pending extends ConfirmAsk {
  resolve: (choice: ConfirmChoice) => void
}

const STORAGE = 'confirmSkip'
let pending: Pending | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

function readSkip(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORAGE) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

function writeSkip(s: Set<string>) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify([...s]))
  } catch {
    // storage blocked: the choice lasts only this session
  }
  emit()
}

/** Ask the user in an in-app dialog. Resolves true at once when the user chose "Don't ask again" for this key. */
export function confirmAsk(a: ConfirmAsk): Promise<boolean> {
  return confirmChoice(a).then((c) => c === 'ok')
}

/** Like confirmAsk, with an optional third answer ('alt'). "Don't ask again" remembers only OK. */
export function confirmChoice(a: ConfirmAsk): Promise<ConfirmChoice> {
  if (a.key && readSkip().has(a.key)) return Promise.resolve('ok')
  pending?.resolve('cancel')
  return new Promise((resolve) => {
    pending = { ...a, resolve }
    emit()
  })
}

export function answerConfirm(answer: boolean | ConfirmChoice, remember = false) {
  const p = pending
  if (!p) return
  pending = null
  const choice: ConfirmChoice = answer === true ? 'ok' : answer === false ? 'cancel' : answer
  if (choice === 'ok' && remember && p.key) writeSkip(new Set([...readSkip(), p.key]))
  emit()
  p.resolve(choice)
}

/** Keys the user chose not to be asked about again. */
export function skippedConfirms(): string[] {
  return [...readSkip()]
}

export function resetConfirms() {
  writeSkip(new Set())
}

function subscribe(f: () => void) {
  subs.add(f)
  return () => subs.delete(f)
}

export function usePendingConfirm() {
  return useSyncExternalStore(subscribe, () => pending)
}

let skipSnap = ''
export function useSkippedConfirms(): string[] {
  const raw = useSyncExternalStore(subscribe, () => {
    const s = skippedConfirms().join('|')
    if (s !== skipSnap) skipSnap = s
    return skipSnap
  })
  return raw ? raw.split('|') : []
}
