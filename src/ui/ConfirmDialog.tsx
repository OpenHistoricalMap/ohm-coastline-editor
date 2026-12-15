import { useEffect, useRef, useState } from 'react'
import { answerConfirm, usePendingConfirm } from './confirm'

/** In-app replacement for window.confirm, with an optional "Don't ask again". */
export function ConfirmDialog() {
  const p = usePendingConfirm()
  const [remember, setRemember] = useState(false)
  const okRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setRemember(false)
    okRef.current?.focus()
  }, [p])

  useEffect(() => {
    if (!p) return
    // capture phase: the editor shortcuts must not see these keys
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation()
      if (e.key === 'Escape') answerConfirm(false)
      else if (e.key === 'Enter') answerConfirm(true, remember)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [p, remember])

  if (!p) return null
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && answerConfirm(false)}>
      <div className={`card confirm-card${p.danger ? ' is-danger' : ''}`} role="alertdialog" aria-modal="true">
        <strong className="confirm-title">{p.title}</strong>
        <p className="confirm-msg">{p.message}</p>
        {p.items && p.items.length > 0 && (
          <ul className="confirm-items">
            {p.items.map((it, i) => (
              <li key={i}>
                {it.href ? (
                  <a href={it.href} target="_blank" rel="noopener noreferrer">
                    {it.label}
                  </a>
                ) : (
                  it.label
                )}
                {it.meta && <span className="muted small"> · {it.meta}</span>}
              </li>
            ))}
          </ul>
        )}
        {p.notes && p.notes.length > 0 && (
          <ul className="confirm-notes small">
            {p.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        )}
        {p.key && (
          <label className="check small confirm-remember">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Don't ask again
          </label>
        )}
        <div className="row confirm-actions">
          <span className="grow" />
          <button onClick={() => answerConfirm(false)}>Cancel (Esc)</button>
          {p.alt && <button onClick={() => answerConfirm('alt')}>{p.alt}</button>}
          <button ref={okRef} className={p.danger ? 'confirm-danger' : 'primary'} onClick={() => answerConfirm(true, remember)}>
            {p.ok ?? 'OK'} (Enter)
          </button>
        </div>
      </div>
    </div>
  )
}
