import { useEffect } from 'react'
import { getBrowserId } from './quizTracking'

type Kind = 'tab' | 'window' | 'away' | 'question'
function send(attemptId: string, kind: Kind, durationMs = 0, questionId?: string) {
  const body = JSON.stringify({attemptId, visitorId: getBrowserId(), eventId: crypto.randomUUID(), kind, durationMs: Math.min(86400000, Math.round(durationMs)), questionId})
  const deliver = () => fetch('/api/quiz/activity', {method:'POST', headers:{'Content-Type':'application/json'}, body, keepalive:true})
  // Same event ID on retry: server ignores duplicates.
  void deliver().then(r => {if (r.status >= 500) throw new Error('retry')}).catch(() => {
    window.setTimeout(() => {void deliver().catch(() => {})}, 1500)
  })
}
const focused = () => document.visibilityState === 'visible' && document.hasFocus()

export function useExamTracking(attemptId: string | undefined, questionId: string | undefined) {
  // Record only signals from this quiz tab, never other applications or their contents.
  useEffect(() => {
    if (!attemptId) return
    let away: number | null = focused() ? null : performance.now()
    let hidden = document.hidden
    let blurred = !document.hasFocus()
    function sync() {
      if (!attemptId) return
      const now = performance.now()
      const nextHidden = document.hidden
      const nextBlurred = !document.hasFocus()
      if (nextHidden && !hidden) send(attemptId, 'tab')
      if (nextBlurred && !blurred && !nextHidden) send(attemptId, 'window')
      hidden = nextHidden; blurred = nextBlurred
      if (!focused()) { if (away === null) away = now }
      else if (away !== null) { send(attemptId, 'away', now - away); away = null }
    }
    function checkpoint() {
      if (attemptId && away !== null) {
        const now = performance.now()
        send(attemptId, 'away', now - away); away = now
      }
    }
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('blur', sync)
    window.addEventListener('focus', sync)
    window.addEventListener('pagehide', checkpoint)
    const timer = window.setInterval(checkpoint, 60_000)
    return () => {
      checkpoint()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('blur', sync)
      window.removeEventListener('focus', sync)
      window.removeEventListener('pagehide', checkpoint)
      window.clearInterval(timer)
    }
  }, [attemptId])

  // Sum only foreground time on an unanswered question; pause during review and feedback.
  useEffect(() => {
    if (!attemptId || !questionId) return
    let start: number | null = focused() ? performance.now() : null
    function checkpoint() {
      if (!attemptId || !questionId || start === null) return
      const now = performance.now()
      if (now - start >= 1) send(attemptId, 'question', now - start, questionId)
      start = focused() ? now : null
    }
    function sync() {
      checkpoint()
      if (focused() && start === null) start = performance.now()
    }
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('blur', sync)
    window.addEventListener('focus', sync)
    window.addEventListener('pagehide', checkpoint)
    const timer = window.setInterval(checkpoint, 30_000)
    return () => {
      checkpoint()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('blur', sync)
      window.removeEventListener('focus', sync)
      window.removeEventListener('pagehide', checkpoint)
      window.clearInterval(timer)
    }
  }, [attemptId, questionId])
}
