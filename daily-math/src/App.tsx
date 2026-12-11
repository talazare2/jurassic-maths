import { useEffect, useLayoutEffect, useState } from 'react'
import type { FormEvent } from 'react'

import MathText from './components/MathText'
import AdminDashboard from './AdminDashboard'
import { useExamTracking } from './lib/examTracking'
import { getBrowserId } from './lib/quizTracking'
import type { DailyQuiz } from './types/quiz'
import { isAnswerCorrect } from './lib/checkAnswer.mjs'
import { catalog, quizUrl, findQuiz, quizKey } from './lib/catalog'
import quizData from './data/legacy/quizzes.json'

import './App.css'

type SavedAnswer = {correct:boolean; submittedAnswer?:string; skipped?:boolean}
type Session = {quiz:DailyQuiz; attemptId:string; answers:Record<string,SavedAnswer>; visited:Record<string,boolean>}
async function post(path:string, body:object) {
  const res = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  if (!res.ok) throw new Error('Connexion indisponible')
  return res.json()
}
function frontier(s:Session) {
  const i=s.quiz.questions.findIndex(q=>q.type==='explanation' ? !s.visited[q.id] : !s.answers[q.id])
  return i<0?s.quiz.questions.length:i
}

// Si le navigateur ne peut pas lire la vidéo, on affiche le GIF original entier.
const DINO_GIF_DURATION_MS = 16 * 700

function QuizApp({ selectedQuiz, testMode = false }: { selectedQuiz: DailyQuiz; testMode?: boolean }) {
  const selectedKey = quizKey(selectedQuiz)
  const [questionIndex, setQuestionIndex] = useState(0)
  const [inputAnswer, setInputAnswer] = useState('')
  const [session,setSession] = useState<Session|null>(() => testMode ? {quiz: selectedQuiz, attemptId:'test', answers:{}, visited:{}} : null)
  const [validationError,setValidationError] = useState('')
  const [restartError,setRestartError] = useState('')
  const [busy,setBusy] = useState(false)
  const [loadError,setLoadError] = useState(false)
  const [reload,setReload] = useState(0)
  const [showDinosaur, setShowDinosaur] = useState(false)
  const [dinoEpisode, setDinoEpisode] = useState(0)
  const [useGifFallback, setUseGifFallback] = useState(false)
  useEffect(() => {
    if (testMode) return
    let active=true
    void post('/api/quiz/session',{visitorId:getBrowserId(),quizKey:selectedKey}).then((data:Session)=>{
      if(active){setSession(data);setQuestionIndex(frontier(data));setLoadError(false)}
    }).catch(()=>{if(active)setLoadError(true)})
    return ()=>{active=false}
  },[reload,testMode,selectedKey])
  useLayoutEffect(()=>{
    window.scrollTo({top:0,left:0,behavior:'instant'})
  },[questionIndex,session?.attemptId])
  useEffect(()=>{
    if(!showDinosaur && !busy && session?.quiz.questions[questionIndex]?.type !== 'explanation') document.querySelector<HTMLElement>('#student-answer, #next-page')?.focus({preventScroll:true})
  },[questionIndex,session,showDinosaur,busy])

  useEffect(() => {
    if (!showDinosaur || !useGifFallback) return
    const timer = window.setTimeout(() => setShowDinosaur(false), DINO_GIF_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [showDinosaur, useGifFallback, dinoEpisode])

  const trackingQuestion = session?.quiz.questions[questionIndex]
  const trackingActive = !testMode && session && frontier(session) < session.quiz.questions.length
  useExamTracking(trackingActive ? session.attemptId : undefined,
    trackingActive && !busy && trackingQuestion && trackingQuestion.type !== 'explanation' && !session.answers[trackingQuestion.id] ? trackingQuestion.id : undefined)

  if (!session) return <main className="empty-screen">{loadError ? <><p>Connexion indisponible.</p><button onClick={()=>{setLoadError(false);setReload(n=>n+1)}}>Réessayer</button></> : 'Chargement du défi…'}</main>
  const quiz=session.quiz
  const totalQuestions=quiz.questions.filter(q=>q.type!=='explanation').length
  const finished=questionIndex>=quiz.questions.length
  const question=quiz.questions[questionIndex]
  const saved=question && session.answers[question.id]
  const submitted=Boolean(saved)
  const isCorrect=Boolean(saved?.correct)
  const score=Object.values(session.answers).filter(a=>a.correct).length
  const currentNumber=quiz.questions.slice(0,questionIndex+1).filter(q=>q.type!=='explanation').length
  const progress=frontier(session)/quiz.questions.length*100
  const limit=frontier(session)
  function go(index:number){setQuestionIndex(index);setInputAnswer('');setValidationError('');setShowDinosaur(false)}
  async function advance(answer?:string){
    if(!question || !session || busy)return
    setBusy(true);setValidationError('')
    try{
      const data = testMode ? {
        answers: question.type === 'explanation' ? session.answers : {...session.answers, [question.id]: {correct:isAnswerCorrect(answer ?? '',question), submittedAnswer:answer}},
        visited: question.type === 'explanation' ? {...session.visited,[question.id]:true} : session.visited
      } : await post('/api/quiz/advance',{visitorId:getBrowserId(),attemptId:session.attemptId,quizKey:selectedKey,questionId:question.id,answer})
      const updated={...session,...data};setSession(updated)
      if(question.type==='explanation')go(Math.min(questionIndex+1,frontier(updated)))
      else if(data.answers[question.id] && !data.answers[question.id].correct && !window.matchMedia('(prefers-reduced-motion: reduce)').matches){setUseGifFallback(false);setDinoEpisode(n=>n+1);setShowDinosaur(true)}
    }catch{setValidationError('Connexion indisponible. Réessaie pour enregistrer ta progression.')}
    finally{setBusy(false)}
  }
  function handleSubmit(event:FormEvent<HTMLFormElement>){event.preventDefault();if(submitted||busy)return;const actual=inputAnswer.trim();if(!actual||actual.length>120){setValidationError('Entre une réponse de 1 à 120 caractères.');return}void advance(actual)}
  async function restartQuiz(){
    if (!session || busy) return
    if (!finished && !window.confirm(testMode ? 'Recommencer le test depuis le début ?' : 'Recommencer depuis le début ? Cette tentative restera visible par le professeur.')) return
    setBusy(true);setValidationError('');setRestartError('')
    try {
      const fresh:Session = testMode ? {...session,answers:{},visited:{}} : await post('/api/quiz/session',{visitorId:getBrowserId(),quizKey:selectedKey,restart:true})
      setSession(fresh);go(0);setUseGifFallback(false)
      window.scrollTo({top:0,left:0,behavior:'instant'})
    } catch {setRestartError('Impossible de recommencer. Ta tentative actuelle est conservée. Réessaie.')}
    finally {setBusy(false)}
  }
  function skipQuestion(){
    if (!testMode || !session || !question || busy || showDinosaur) return
    const updated = question.type === 'explanation'
      ? {...session, visited:{...session.visited,[question.id]:true}}
      : {...session, answers: saved ? session.answers : {...session.answers,[question.id]:{correct:false,skipped:true}}}
    setSession(updated);go(Math.min(questionIndex+1,frontier(updated)))
  }
  function nextQuestion(){go(Math.min(questionIndex+1,limit))}

  return (
    <div className="site-shell">
      {/* Une toute petite identité de marque : le quiz reste au premier plan. */}
      <header className="site-header">
        <span className="wordmark">JURASSIC <span>MATHS</span><span aria-hidden="true"> ·</span></span>
        <span className="daily-label">{quiz.title}</span><a className="library-back" href={testMode?"/admin/test":"/"}>← Sommaire</a>
      </header>

      <main className="focus-card" aria-label="Défi de mathématiques">
        {testMode ? <div className="test-toolbar"><div><strong>MODE TEST · Entraînement libre</strong><small>Essais illimités · Aucun résultat ni suivi envoyé au professeur.</small></div><div className="test-actions"><button type="button" disabled={busy} onClick={restartQuiz}>↻ Recommencer depuis le début</button><a href={quizUrl(selectedKey)}>Mode élève →</a></div></div> : <><p className="tracking-notice">Pendant le défi, les changements d’onglet et les pertes de focus ainsi que les durées sont enregistrés pour le professeur. La copie des énoncés est désactivée. Le collage des réponses reste autorisé. Chaque nouvelle tentative est enregistrée.</p><div className="restart-row"><button type="button" disabled={busy} onClick={restartQuiz}>↻ Recommencer depuis le début</button></div></>}
        {restartError && <p className="restart-error" role="alert">{restartError}</p>}
        <div className="card-head">
          <span className="head-topic">{finished ? 'Défi terminé' : question?.category}</span>
          <span className="question-number">{finished ? `${totalQuestions} / ${totalQuestions}` : question?.type==='explanation' ? 'Explication' : `Question ${currentNumber} / ${totalQuestions}`}</span>
        </div>

        <div className="progress-track" role="progressbar"
          aria-label="Progression du défi"
          aria-valuemin={0} aria-valuemax={quiz.questions.length}
          aria-valuenow={limit}>
          <div className="progress-fill" style={{ width: `${finished ? 100 : progress}%` }} />
        </div>

        {finished ? (
          <section className="workspace results-panel" aria-live="polite">
            <p className="section-kicker">Défi terminé</p>
            <h1>{score === totalQuestions ? 'Survie parfaite !' : 'Tu as survécu au Crétacé !'}</h1>
            <div className="big-score" aria-label={`Score : ${score} sur ${totalQuestions}`}>{score}<span> / {totalQuestions}</span></div>
            <p>Bravo, tu as terminé les exercices.</p>
            {testMode && <p>Questions passées : {Object.values(session.answers).filter(a=>a.skipped).length}</p>}
            <button className="primary-button" disabled={busy} onClick={restartQuiz}>↻ Refaire le quiz</button><a className="library-back" href={testMode?"/admin/test":"/"}>Choisir un autre sujet →</a>
            
          </section>
        ) : question && (
          <section className={`workspace${question.type==='explanation' ? ' workspace-lesson' : ''}`} key={question.id}>
            <div className="question-area protected-question" onCopy={event => event.preventDefault()} onCut={event => event.preventDefault()}>
              <p className="section-kicker">{question.type==='explanation' ? 'À lire' : 'À toi de jouer'}</p>
              <div className={question.figure ? 'lesson-with-figure' : undefined}>
                <div className={`math-display${question.type==='explanation' ? ' lesson-text' : ''}`}><MathText>{question.statement}</MathText></div>
                {question.figure && <figure className="lesson-figure">
                  <img src={question.figure.src} alt={question.figure.alt} />
                  {question.figure.caption && <figcaption>{question.figure.caption}</figcaption>}
                </figure>}
              </div>
            </div>

            {question.type==='explanation' ? <div>
              {validationError && <p role="alert">{validationError}</p>}
              <button id="next-page" className="primary-button" disabled={busy} onClick={()=>session.visited[question.id]?nextQuestion():void advance()}>Continuer →</button>
            </div> : !submitted ? (
              <form className="answer-form" onSubmit={handleSubmit}>
                <label htmlFor="student-answer">Ta réponse</label>
                <input
                  id="student-answer"
                  disabled={busy}
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder=""
                  value={inputAnswer}
                  onChange={event => {
                    setInputAnswer(event.target.value)
                    setValidationError('')
                  }}
                  aria-invalid={Boolean(validationError)}
                  aria-describedby={validationError ? 'answer-error' : 'answer-help'}
                />
                <p className="input-help" id="answer-help">Nombre, mot, expression ou lettre du QCM · Entrée pour vérifier</p>
                {validationError && <p className="error-message" id="answer-error" role="alert">{validationError}</p>}
                <button className="primary-button" type="submit" disabled={busy}>Vérifier <span aria-hidden="true">→</span></button>
              </form>
            ) : !showDinosaur && (
              <div className={`feedback-panel ${isCorrect ? 'feedback-win' : saved?.skipped ? 'feedback-skipped' : 'feedback-lose'}`} role="status">
                <h2>{isCorrect ? 'Bien joué !' : saved?.skipped ? 'Question passée' : 'Croc ! Pas cette fois.'}</h2>
                <p>Ta réponse : <strong>{saved?.submittedAnswer ?? '—'}</strong> {testMode ? '(test)' : '(enregistrée)'}</p>
                <p className="expected-answer">Réponse attendue : <strong>{question.answer}</strong></p>
                <div className="explanation"><MathText>{question.explanation}</MathText></div>
                {isCorrect && (
                  <img
                    className="success-inline-gif"
                    src="/triceratops-aura-100.gif"
                    alt="Tricératops immobile : ses lunettes pixelisées descendent, puis AURA +100 apparaît"
                  />
                )}
                <button id="next-page" className="primary-button" type="button" onClick={nextQuestion}>
                  {questionIndex === quiz.questions.length-1 ? 'Voir mon score' : 'Question suivante'} <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
          </section>
        )}

        {testMode && !finished && !showDinosaur && !busy && <div className="test-skip-row"><button type="button" className="test-skip" onClick={skipQuestion}>Passer (Skip) →</button></div>}
        {!showDinosaur && !busy && questionIndex>0 && <div className="review-navigation"><button type="button" onClick={()=>go(questionIndex-1)}>← Précédent</button>{questionIndex<limit && <button type="button" onClick={()=>go(limit)}>Reprendre le défi →</button>}</div>}
        {/* Mauvaise réponse : on conserve l'animation T. rex existante. */}
        {showDinosaur && (
          <div className="dino-overlay" role="status" aria-label="Le T. rex apparaît et mord après une mauvaise réponse.">
            <p className="dino-caption">Oh non… le T. rex !</p>
            <div className="dino-stage">
              {useGifFallback ? (
                <img
                  className="dino-media"
                  key={`${dinoEpisode}-gif`}
                  src={`/trex-attaque.gif?episode=${dinoEpisode}`}
                  alt="Un tyrannosaure dessiné entre par la droite, mord et repart"
                />
              ) : (
                <video
                  className="dino-media"
                  key={dinoEpisode}
                  src="/trex-attaque-fullscreen.mp4"
                  autoPlay
                  muted
                  playsInline
                  preload="auto"
                  aria-label="Un tyrannosaure dessiné entre par la droite, mord et repart"
                  onEnded={() => setShowDinosaur(false)}
                  onError={() => setUseGifFallback(true)}
                />
              )}
            </div>
            <button className="skip-animation" type="button" onClick={() => setShowDinosaur(false)}>
              Passer l’animation
            </button>
          </div>
        )}
      </main>
    </div>
  )
}

function Theory({quiz,testMode=false}:{quiz:DailyQuiz;testMode?:boolean}) {
  const lessons=quiz.questions.filter(q=>q.type==='explanation' && q.id!=='introduction')
  return <div className="site-shell library-shell"><header className="site-header"><span className="wordmark">JURASSIC <span>MATHS</span></span><a className="library-back" href={testMode?'/admin/test':'/'}>← Sommaire</a></header><main className="library-main"><p className="section-kicker">Explications théoriques</p><h1>{quiz.title}</h1>{lessons.map(q=><section className="theory-page" key={q.id}><div className={q.figure?'lesson-with-figure':undefined}><div className="math-display lesson-text"><MathText>{q.statement}</MathText></div>{q.figure&&<figure className="lesson-figure"><img src={q.figure.src} alt={q.figure.alt}/>{q.figure.caption&&<figcaption>{q.figure.caption}</figcaption>}</figure>}</div></section>)}</main></div>
}
function Library({testMode=false}: {testMode?:boolean}) {
  const algebra=['reduire','developper','egalites','equations','calcul-litteral']
  const thales=['thales-paralleles','thales-proportions','thales-theoreme','thales']
  const order=['arrondis','aires', ...algebra, 'fractions','puissances',...thales, 'pythagore']
  const rank=(key:string)=>order.includes(key)?order.indexOf(key):order.length
  const topics = catalog.filter(x=>x.section==='theory').sort((a,b)=>rank(a.subject)-rank(b.subject)||a.quiz.title.localeCompare(b.quiz.title))
  const weekly=catalog.filter(x=>x.section==='exercice_new')
  const archives=catalog.filter(x=>x.section==='exercice_old').sort((a,b)=>rank(a.key.slice(8))-rank(b.key.slice(8))||a.quiz.title.localeCompare(b.quiz.title,'fr'))
  const symbols:Record<string,string> = {arrondis:'≈',reduire:'a+b',developper:'( )',egalites:'=',equations:'x = ?',pythagore:'△',aires:'▧',thales:'∠∥', 'thales-paralleles': '∥','thales-proportions':'a/b', 'thales-theoreme':'△',puissances:'10ⁿ',fractions:'½'}
  const theoryUrl=(key:string)=>`${testMode?'/admin/test':'/'}?theory=${encodeURIComponent(key)}`
  type Entry=typeof topics[number]
  const isAlgebra=(entry:Entry)=>algebra.includes(entry.subject)
  const renderCard=({quiz,key,subject}:Entry,mode:'weekly'|'theory'|'archive')=><a className="topic-card" key={key} href={mode==='theory'?theoryUrl(key):quizUrl(key,testMode)}>{mode!=='archive'&&<span className="topic-symbol" aria-hidden="true">{symbols[subject]||'✦'}</span>}<h3>{quiz.title.replace(' — anciens exercices','')}</h3>{mode!=='theory'&&<span className="topic-meta">{mode==='weekly'&&`${quiz.questions.filter(q=>q.type==='explanation'&&q.id!=='introduction').length} cours · `}{quiz.questions.filter(q=>q.type!=='explanation').length} exercices</span>}<span className="topic-link">{mode==='theory'?'Lire le cours':mode==='weekly'?'Commencer le devoir':'Faire les exercices'} →</span></a>
  const renderGroups=(entries:Entry[],mode:'weekly'|'theory'|'archive')=>{
    const groups=[{id:'calcul-litteral',title:'Calcul littéral',symbol:'a+b',members:entries.filter(isAlgebra)},{id:'thales',title:'Théorème de Thalès',symbol:'∠∥',members:entries.filter(e=>thales.includes(e.subject))}]
    return <div className="library-grid">{entries.map(entry=>{const group=groups.find(g=>g.members.includes(entry)); return !group?renderCard(entry,mode):entry===group.members[0]?<details className="algebra-group" key={group.id}><summary>{mode!=='archive'&&<span className="topic-symbol" aria-hidden="true">{group.symbol}</span>}<strong>{group.title}</strong><span className="topic-meta">{group.members.length} sous-thèmes · Choisir un sujet</span></summary><div className="library-grid">{group.members.map(item=>renderCard(item,mode))}</div></details>:null})}</div>
  }
  return <div className="site-shell library-shell">
    <header className="site-header"><span className="wordmark">JURASSIC <span>MATHS</span></span><nav className="library-nav">{testMode && <a href="/">Mode élève</a>}<a href="/admin">Espace professeur</a></nav></header>
    <main className="library-main">
      <section className="library-hero"><p className="section-kicker">MATHMAZE · 4e</p><h1>{testMode?'Entraînement libre':'Choisis ton aventure'}</h1><p>{testMode?'Mode TEST : aucun résultat transmis au professeur.':'Fais tes devoirs, révise les cours ou entraîne-toi sur les anciens exercices.'}</p></section>
      <nav className="library-nav section-nav" aria-label="Rubriques"><a href="#semaine">Devoirs de cette semaine</a><a href="#theorie">Théorie</a><a href="#archives">Anciens devoirs</a></nav>
      <aside className="home-instructions"><h2>📌 Comment faire ton devoir ?</h2><ol><li>Lis le cours et note les règles importantes dans ton carnet.</li><li>Résous les exercices sur papier en détaillant tes calculs.</li><li>Saisis tes réponses sur le site.</li><li>Lis les corrections et corrige tes erreurs dans ton carnet.</li></ol><p><strong>Le site vérifie tes réponses, mais ton raisonnement doit être écrit dans ton carnet.</strong></p></aside>
      <section id="semaine"><h2>1. Devoirs de cette semaine</h2><p className="library-note">Lis la théorie, puis fais les exercices.</p>{renderGroups(weekly,'weekly')}</section>
      <section id="theorie"><h2>2. Explications théoriques</h2><p className="library-note">Consulte les cours librement, sans exercices ni suivi.</p>{renderGroups(topics.filter(x=>x.quiz.questions.some(q=>q.type==='explanation'&&q.id!=='introduction')),'theory')}</section>
      <section id="archives"><h2>3. Anciens devoirs</h2><p className="library-note">Retrouve les exercices des anciens devoirs, classés par sujet.</p>{renderGroups(archives,'archive')}</section>
    </main></div>
}
function TeacherTest() {
  const [allowed, setAllowed] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    const check = () => fetch('/api/admin/status', {credentials:'same-origin', cache:'no-store'})
      .then(async res => { if (!res.ok) throw new Error('Connexion indisponible'); return res.json() })
      .then(data => { if (!active) return; if (data.loggedIn === true) {setAllowed(true); setFailed(false)} else window.location.replace('/admin') })
      .catch(() => { if (active) {setAllowed(false); setFailed(true)} })
    void check()
    const timer = window.setInterval(() => void check(), 30000)
    window.addEventListener('focus', check)
    return () => {active=false; window.clearInterval(timer); window.removeEventListener('focus', check)}
  }, [])
  if (!allowed) return <main className="empty-screen"><p>{failed?'Impossible de vérifier la connexion professeur.':'Vérification de la connexion professeur…'}</p><a href="/admin">Espace professeur</a></main>
  const theory = new URLSearchParams(window.location.search).get('theory')
  if (theory !== null) { const quiz=(findQuiz(`theory-${theory}`) || findQuiz(theory)); return quiz ? <Theory quiz={quiz} testMode/> : <Library testMode/> }
  const key = new URLSearchParams(window.location.search).get('topic')
  if (key === null) return <Library testMode/>
  const quiz = findQuiz(key)
  return quiz ? <QuizApp key={key} selectedQuiz={quiz} testMode/> : <main className="empty-screen"><p>Sujet introuvable.</p><a href="/admin/test">Retour au sommaire TEST</a></main>
}
function LegacyTestRedirect() {
  useEffect(() => {window.location.replace('/admin/test'+window.location.search)}, [])
  return null
}
function App() {
  const path=window.location.pathname.replace(/\/$/, '')
  if (path === '/admin') return <AdminDashboard />
  if (path === '/admin/test') return <TeacherTest />
  if (path === '/test') return <LegacyTestRedirect />
  const theory=new URLSearchParams(window.location.search).get('theory')
  if (theory !== null) { const quiz=(findQuiz(`theory-${theory}`) || findQuiz(theory)); return quiz ? <Theory quiz={quiz}/> : <Library/> }
  const key=new URLSearchParams(window.location.search).get('topic')
  if (key !== null) {
    const quiz=findQuiz(key)
    if (!quiz) return <main className="empty-screen"><p>Sujet introuvable.</p><a href="/">Retour au sommaire</a></main>
    return <QuizApp key={key} selectedQuiz={quiz}/>
  }
  if (path==='/quiz') return <QuizApp selectedQuiz={quizData.quizzes[0] as DailyQuiz}/>
  return <Library/>
}

export default App
