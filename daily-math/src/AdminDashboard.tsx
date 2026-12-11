import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import './AdminDashboard.css'
import {catalog} from './lib/catalog'

type Answer = {
  questionId: string, correct: boolean, answeredAt: string, order: number,
  submittedAnswer?: string | number, expectedAnswer?: string, statement?: string
}
type Activity = {tabCount:number; windowCount:number; awayMs:number; questionMs:Record<string,number>; events:{kind:'tab'|'window';at:string}[]}
function duration(ms: number | undefined) {
  if (ms === undefined) return '—'
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}
type Attempt = {
  attemptId: string, visitorId: string, ip: string, firstIp: string,
  quizTitle: string, startedAt: string, lastSeenAt: string, completedAt: string | null,
  totalQuestions: number, answeredCount: number, score: number, answers: Answer[], activity?: Activity | null,
}
type Results = {attempts: Attempt[], retentionDays: number}

async function api(path: string, options?: RequestInit) {
  const res = await fetch(path, {credentials:'same-origin', cache:'no-store', ...options})
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`)
  return data
}
function dateText(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('fr-FR', {dateStyle:'medium', timeStyle:'short'})
}

type Page = {id:string;anchor:string;position:'before'|'after';statement:string}
function PageEditor({quizKey}: {quizKey:string}){
  const [pages,setPages]=useState<Page[]>([])
  const [questions,setQuestions]=useState<{id:string;statement:string}[]>([])
  const [status,setStatus]=useState('')
  const [ready,setReady]=useState(false)
  const [saving,setSaving]=useState(false)
  useEffect(()=>{void api('/api/admin/pages?topic='+encodeURIComponent(quizKey)).then(d=>{setPages(d.pages);setQuestions(d.questions);setReady(true)}).catch(()=>setStatus('Chargement impossible.'))},[quizKey])
  function update(i:number, patch:Partial<Page>){setPages(old=>old.map((p,j)=>i===j?{...p,...patch}:p))}
  async function save(){setSaving(true);try{await api('/api/admin/pages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pages,quizKey})});setStatus('Pages enregistrées pour les nouvelles tentatives.')}catch(e){setStatus(String(e))}finally{setSaving(false)}}
  return <section className="admin-card page-editor"><h2>Pages d’explication</h2><p>Insère du texte ou des formules Markdown/LaTeX avant ou après une question. Les tentatives déjà commencées gardent leur version.</p>
    {pages.map((p,i)=><fieldset key={p.id} disabled={saving}><legend>Page {i+1}</legend><select aria-label="Position" value={p.position} onChange={e=>update(i,{position:e.target.value as Page['position']})}><option value="before">Avant</option><option value="after">Après</option></select><select aria-label="Question" value={p.anchor} onChange={e=>update(i,{anchor:e.target.value})}>{questions.map((q,j)=><option key={q.id} value={q.id}>{j+1} — {q.statement.slice(0,75)}</option>)}</select><textarea aria-label="Texte de l’explication" rows={5} value={p.statement} onChange={e=>update(i,{statement:e.target.value})}/><button onClick={()=>setPages(old=>old.filter((_,j)=>j!==i))}>Supprimer</button></fieldset>)}
    <button disabled={!ready||saving||!questions.length} onClick={()=>setPages(old=>[...old,{id:'page-'+crypto.randomUUID(),anchor:questions[0].id,position:'before',statement:''}])}>+ Ajouter une page</button>{' '}<button disabled={!ready||saving} onClick={()=>void save()}>Enregistrer les pages</button><p role="status">{status}</p></section>
}

export default function AdminDashboard() {
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null)
  const [password, setPassword] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<Results | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const [selectedKey,setSelectedKey]=useState(catalog.find(x=>x.topic)?.key || catalog[0]?.key || '')
  const [filter,setFilter]=useState('')

  const refresh = useCallback(async () => {
    try {
      const data = await api('/api/admin/results') as Results
      setResults(data)
      setError('')
    } catch (err) {
      if (String(err).includes('Teacher login required')) { setLoggedIn(false); setResults(null) }
      else setError(err instanceof Error ? err.message : 'Impossible de charger les statistiques.')
    }
  }, [])
  useEffect(() => {
    let active = true
    void api('/api/admin/status').then(({loggedIn: yes}) => {
      if (active) setLoggedIn(Boolean(yes))
    }).catch(() => { if (active) {setLoggedIn(false); setError('Serveur indisponible.')} })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!loggedIn) return
    const initial = window.setTimeout(() => void refresh(), 0)
    const interval = window.setInterval(() => void refresh(), 20_000)
    return () => { window.clearTimeout(initial); window.clearInterval(interval) }
  }, [loggedIn, refresh])
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setWorking(true); setError('')
    try {
      await api('/api/admin/login', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({password})})
      setPassword(''); setLoggedIn(true)
    } catch (err) { setError(err instanceof Error ? err.message : 'Connexion impossible.') }
    finally { setWorking(false) }
  }
  async function logout() {
    try { await api('/api/admin/logout', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'}) }
    finally { setLoggedIn(false); setResults(null) }
  }

  const allAttempts = results?.attempts || []
  const attempts = allAttempts.filter(a=>!filter||a.quizTitle===filter)
  const completed = attempts.filter(a => a.completedAt)
  const devices = new Set(attempts.map(a => a.visitorId)).size
  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div><span className="admin-brand">JURASSIC <strong>MATHS</strong></span><h1>Espace professeur</h1></div>
        <div className="admin-header-actions"><a href="/">↗ Sommaire</a>{loggedIn && <><a href="/admin/test" target="_blank" rel="noopener noreferrer">↗ Mode test</a><button onClick={() => void logout()}>Déconnexion</button></>}</div>
      </header>
      {loggedIn === null ? <p>Chargement…</p> : !loggedIn ? (
        <section className="admin-card admin-login">
          <h2>Accès réservé au professeur</h2>
          <p>Les élèves n'ont aucun compte ni code à saisir. Le suivi démarre automatiquement.</p>
          <form onSubmit={event => void login(event)}>
            <label htmlFor="admin-password">Mot de passe professeur</label>
            <input id="admin-password" type="password" autoComplete="current-password" required
              value={password} onChange={event => setPassword(event.target.value)} />
            <button disabled={working} type="submit">{working ? 'Connexion…' : 'Se connecter'}</button>
          </form>
          {error && <p className="admin-error" role="alert">{error}</p>}
        </section>
      ) : (
        <>
          <section className="admin-card"><label htmlFor="edit-topic">Sujet à modifier : </label><select id="edit-topic" value={selectedKey} onChange={e=>setSelectedKey(e.target.value)}>{catalog.filter(x=>x.section!=='exercice_old' && x.section!=='theory').map(x=><option key={x.key} value={x.key}>{x.quiz.title}</option>)}</select></section><PageEditor key={selectedKey} quizKey={selectedKey}/>
          <section className="admin-stats" aria-label="Résumé des statistiques">
            <div className="admin-card"><span>Tentatives</span><strong>{attempts.length}</strong></div>
            <div className="admin-card"><span>Devoirs terminés</span><strong>{completed.length}</strong></div>
            <div className="admin-card"><span>Identifiants navigateur</span><strong>{devices}</strong></div>
            <div className="admin-card"><span>Dernier score terminé</span><strong>{completed.length ? `${completed[0].score}/${completed[0].totalQuestions}` : '—'}</strong></div>
          </section>
          <section className="admin-card admin-report">
            <div className="admin-report-head">
              <div><h2>Résultats des devoirs</h2><p>Mis à jour toutes les 20 secondes · Conservation {results?.retentionDays ?? 90} jours</p></div>
              <div className="admin-report-actions"><label> Sujet : <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Tous les sujets</option>{[...new Set(allAttempts.map(a=>a.quizTitle))].sort().map(t=><option key={t}>{t}</option>)}</select></label>
                <button onClick={() => void refresh()}>Actualiser</button>
                <a href="/api/admin/export.csv" className="admin-export">Exporter CSV ↓</a>
              </div>
            </div>
            {error && <p role="alert" className="admin-error">{error}</p>}
            {!attempts.length ? <p>Aucune visite enregistrée pour le moment.</p> : (
              <div className="admin-table-scroll"><table>
                <thead><tr><th>Sujet</th><th>État</th><th>Début</th><th>Dernière activité</th><th>IP vue</th><th>Navigateur</th><th>Progression</th><th>Score</th><th>Onglets masqués</th><th>Pertes de focus</th><th>Hors quiz</th><th>Détails</th></tr></thead>
                <tbody>{attempts.map(a => (
                  <tr key={a.attemptId}><td>{a.quizTitle}</td>
                    <td><span className={`admin-pill ${a.completedAt ? 'done' : 'progress'}`}>{a.completedAt ? 'Terminé' : 'En cours'}</span></td>
                    <td>{dateText(a.startedAt)}</td><td>{dateText(a.lastSeenAt)}</td>
                    <td><code>{a.ip}</code></td><td title={a.visitorId}><code>{a.visitorId.slice(0, 8)}…</code></td>
                    <td>{a.answeredCount} / {a.totalQuestions}</td><td><strong>{a.score} / {a.totalQuestions}</strong></td>
                    <td>{a.activity?.tabCount ?? '—'}</td><td>{a.activity?.windowCount ?? '—'}</td><td>{duration(a.activity?.awayMs)}</td>
                    <td><button aria-expanded={opened === a.attemptId} onClick={() => setOpened(opened === a.attemptId ? null : a.attemptId)}>
                      {opened === a.attemptId ? 'Fermer' : 'Voir'}</button>
                      {opened === a.attemptId && <div className="admin-details"><strong>Réponses par question</strong>
                        {a.answers.length ? a.answers.map(answer => <div className="admin-answer" key={answer.questionId}>
                          <strong>Question {answer.order} — {answer.correct ? '✓ Juste' : '✗ Faux'}</strong>
                          {answer.statement && <p className="admin-answer-statement">{answer.statement}</p>}
                          <p>Réponse de l'élève : <strong>{answer.submittedAnswer ?? 'Non enregistrée (ancienne tentative)'}</strong></p>
                          <p>Réponse attendue : <strong>{answer.expectedAnswer ?? 'Non enregistrée (ancienne tentative)'}</strong></p>
                          <small>{dateText(answer.answeredAt)} · Temps actif : {duration(a.activity?.questionMs[answer.questionId])}</small>
                        </div>) : <p>Aucune réponse encore.</p>}
                        {a.activity && <div className="admin-answer"><strong>Activité du quiz (200 derniers signaux)</strong>
                          {a.activity.events.length ? a.activity.events.map((event,i)=><p key={i}>{dateText(event.at)} — {event.kind==='tab'?'Onglet masqué':'Perte de focus'}</p>) : <p>Aucun signal enregistré.</p>}
                          {Object.entries(a.activity.questionMs).filter(([id])=>!a.answers.some(answer=>answer.questionId===id)).map(([id,ms])=><p key={id}>Question {id} (en cours) : {duration(ms)}</p>)}
                        </div>}
                        {a.firstIp !== a.ip && <p>Première IP : {a.firstIp}</p>}
                        {a.completedAt && <p>Terminé : {dateText(a.completedAt)}</p>}
                      </div>}
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
            <p className="admin-footnote">Les signaux de focus et de visibilité peuvent se chevaucher et ne prouvent pas une utilisation de l’IA. Les durées sont estimées. Le temps actif par question exclut la correction et la relecture. — signifie aucune donnée enregistrée.</p>
            <p className="admin-footnote">Une adresse IP ou un identifiant de navigateur aide à retrouver une tentative, mais ne prouve pas à lui seul qui a réalisé le devoir. Les IP peuvent changer ou être partagées.</p>
          </section>
        </>
      )}
    </main>
  )
}
