// Shared done / ignored marks (Cloudflare Worker in worker/). Off when VITE_MARKS_URL is empty.
import { SERVERS, type ServerName } from '../config'
import { token } from './auth'

export interface Mark {
  issue_id: string
  status: 'done' | 'ignored'
  type: string
  lon: number | null
  lat: number | null
  note: string
  ohm_user: string
  /** ISO time of the mark */
  at: string
}

export const MARKS_URL = ((import.meta.env.VITE_MARKS_URL as string) || '').replace(/\/+$/, '')

export async function fetchMarks(): Promise<Mark[]> {
  const res = await fetch(`${MARKS_URL}/marks`)
  if (!res.ok) throw new Error(`marks: ${res.status}`)
  return (await res.json()) as Mark[]
}

function auth(server: ServerName): Record<string, string> {
  const t = token(SERVERS[server])
  if (!t) throw new Error('log in to share your marks with the other editors')
  return { Authorization: `Bearer ${t}` }
}

export async function putMark(server: ServerName, m: Pick<Mark, 'issue_id' | 'status'> & Partial<Pick<Mark, 'type' | 'lon' | 'lat' | 'note'>>) {
  const res = await fetch(`${MARKS_URL}/marks`, {
    method: 'PUT',
    headers: { ...auth(server), 'Content-Type': 'application/json' },
    body: JSON.stringify(m),
  })
  if (!res.ok) throw new Error(`marks: ${res.status} ${await res.text()}`)
  return (await res.json()) as Pick<Mark, 'issue_id' | 'status' | 'ohm_user' | 'at'>
}

export async function deleteMark(server: ServerName, issueId: string) {
  const res = await fetch(`${MARKS_URL}/marks/${encodeURIComponent(issueId)}`, { method: 'DELETE', headers: auth(server) })
  if (!res.ok) throw new Error(`marks: ${res.status} ${await res.text()}`)
}
