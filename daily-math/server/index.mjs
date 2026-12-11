import { buildCatalog } from '../src/lib/buildCatalog.mjs'
// Jurassic Maths: same-origin backend + Neon Postgres for one-student tracking.
// Install dependency: npm install pg
// Run locally: node --env-file=.env server/index.mjs (Node >= 20.6).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { isAnswerCorrect } from '../src/lib/checkAnswer.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const QUIZZES_PATH = path.join(ROOT, 'src', 'data', 'legacy', 'quizzes.json')
const DATABASE_URL = process.env.DATABASE_URL || ''
const PORT = Number(process.env.PORT || 3001)
const TRUST_PROXY = process.env.TRUST_PROXY === 'true' // ONLY if behind a trusted proxy.
const IS_PRODUCTION = process.env.NODE_ENV === 'production'
const RETENTION_DAYS = Math.max(1, Number(process.env.RETENTION_DAYS || 90))
const PASSWORD = process.env.ADMIN_PASSWORD || ''
if (PASSWORD.length < 12 || PASSWORD.startsWith('REPLACE_WITH_')) {
  console.error('Set ADMIN_PASSWORD (minimum 12 characters) in .env before starting the server.')
  process.exit(1)
}
if (!/^postgres(ql)?:\/\//.test(DATABASE_URL)) {
  console.error('Set DATABASE_URL to the Neon PostgreSQL connection string before starting.')
  process.exit(1)
}
const pool = new pg.Pool({
  connectionString: DATABASE_URL, max: 3,
  connectionTimeoutMillis: 20000, idleTimeoutMillis: 30000,
})
pool.on('error', e => console.error('Neon idle connection issue:', e.message))
const SESSION_MS = 12 * 60 * 60 * 1000
const sessions = new Map() // SHA-256(token) -> expiration timestamp; cleared on restart.
const loginFailures = new Map()
const writeBudgets = new Map()
const activityBudgets = new Map()


function getIp(req) {
  const forwarded = TRUST_PROXY ? req.headers['x-forwarded-for'] : undefined
  const candidate = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim()
  return String(candidate || req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '').slice(0, 100)
}
function json(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(JSON.stringify(body))
}
function error(status, message) { const e = new Error(message); e.status = status; return e }
function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true // Non-browser clients; admin still requires a session.
  try {
    const expected = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin :
      `${IS_PRODUCTION ? 'https' : 'http'}://${req.headers.host}`
    return new URL(origin).origin === expected
  } catch { return false }
}
async function readBody(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw error(415, 'JSON required')
  let text = ''
  for await (const chunk of req) {
    text += chunk.toString('utf8')
    if (text.length > 1000000) throw error(413, 'Request too large')
  }
  try { return JSON.parse(text) } catch { throw error(400, 'Invalid JSON') }
}
function sha(value) { return crypto.createHash('sha256').update(String(value)).digest('hex') }
function equalSecret(a, b) {
  return crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)))
}
function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map(s => s.trim().split(/=(.*)/s).slice(0, 2)).filter(pair => pair.length === 2))
}
function authorized(req) {
  const token = cookies(req).jurassic_admin
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false
  const expiry = sessions.get(sha(token))
  if (!expiry) return false
  if (expiry <= Date.now()) { sessions.delete(sha(token)); return false }
  return true
}
function requireAdmin(req) { if (!authorized(req)) throw error(401, 'Teacher login required') }
function sessionCookie(token, maxAge) {
  return `jurassic_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${IS_PRODUCTION ? '; Secure' : ''}`
}
function rateLimit(map, key, max, durationMs) {
  const now = Date.now()
  let item = map.get(key)
  if (!item || now > item.until) item = { count: 0, until: now + durationMs }
  item.count += 1
  map.set(key, item)
  if (map.size > 2000) for (const [k, v] of map) if (v.until < now) map.delete(k)
  if (item.count > max) throw error(429, 'Too many requests; try later')
}
let teacherPages = new Map()
function readCatalog() {
  const base = path.dirname(path.dirname(QUIZZES_PATH))
  const files = fs.readdirSync(base,{recursive:true}).filter(f=>f.endsWith('.json')).sort().map(f=>[f,JSON.parse(fs.readFileSync(path.join(base,f),'utf8'))])
  const entries = buildCatalog(files)
  const catalog = new Map(entries.filter(e=>e.section!=='theory').map(e=>[e.key,e.quiz]))

  return catalog
}
function readQuiz(key) {
  const catalog=readCatalog()
  const quizKey=key===undefined ? [...catalog.values()].find(q=>q.id===4)?.title : key
  const quiz=catalog.get(quizKey)
  if (!quiz) throw error(404,'Sujet introuvable')
  const pages=quizKey.startsWith('archive-') ? [] : teacherPages.get(quizKey)||[]
  const questions = quiz.questions.flatMap(q => [
    ...pages.filter(p => p.anchor === String(q.id) && p.position === 'before').map(p => ({...p, type:'explanation', category:'Explication', answer:'', explanation:'', difficulty:0})),
    q,
    ...pages.filter(p => p.anchor === String(q.id) && p.position === 'after').map(p => ({...p, type:'explanation', category:'Explication', answer:'', explanation:'', difficulty:0}))
  ])
  return { quiz: {...quiz, questions}, quizKey }
}
// Each attempt is stored as a JSONB document. Transactional row locks prevent
// lost answers on concurrent requests and duplicate deliveries from the browser.
async function initDb() {
  await pool.query(`CREATE TABLE IF NOT EXISTS homework_attempts (
    attempt_id TEXT PRIMARY KEY,
    visitor_id TEXT NOT NULL,
    quiz_key TEXT NOT NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payload JSONB NOT NULL
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS homework_activity (
    event_id TEXT PRIMARY KEY,
    attempt_id TEXT NOT NULL REFERENCES homework_attempts(attempt_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('tab','window','away','question')),
    question_id TEXT,
    duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`)
  await pool.query('CREATE INDEX IF NOT EXISTS idx_homework_activity_attempt ON homework_activity(attempt_id)')
  await pool.query('CREATE TABLE IF NOT EXISTS homework_settings (key TEXT PRIMARY KEY, value JSONB NOT NULL)')
  const settings=(await pool.query("SELECT key,value FROM homework_settings WHERE key = 'pages' OR key LIKE 'pages:%'")).rows
  const legacyKey=readQuiz().quizKey
  for (const row of settings) if(row.key==='pages') teacherPages.set(legacyKey,row.value||[])
  for (const row of settings) if(row.key.startsWith('pages:')) teacherPages.set(row.key.slice(6),row.value||[])
  await pool.query('CREATE INDEX IF NOT EXISTS idx_homework_started_at ON homework_attempts(started_at DESC)')
}
async function getDb() {
  // Keep just the last RETENTION_DAYS days, even if there was no traffic for a while.
  await pool.query(`DELETE FROM homework_attempts
    WHERE started_at < NOW() - ($1::integer * INTERVAL '1 day')`, [RETENTION_DAYS])
  const result = await pool.query('SELECT payload FROM homework_attempts ORDER BY started_at DESC')
  const activity = await pool.query(`SELECT attempt_id, kind, question_id, COUNT(*)::integer AS count,
    SUM(duration_ms)::double precision AS duration_ms FROM homework_activity GROUP BY attempt_id,kind,question_id`)
  const signals = await pool.query(`SELECT attempt_id, kind, recorded_at FROM homework_activity
    WHERE kind IN ('tab','window') ORDER BY recorded_at DESC`)
  const byAttempt = new Map()
  for (const row of activity.rows) {
    if (!byAttempt.has(row.attempt_id)) byAttempt.set(row.attempt_id, {tabCount:0, windowCount:0, awayMs:0, questionMs:{}, events:[]})
    const a=byAttempt.get(row.attempt_id)
    if (row.kind==='tab') a.tabCount=row.count
    if (row.kind==='window') a.windowCount=row.count
    if (row.kind==='away') a.awayMs=row.duration_ms
    if (row.kind==='question') a.questionMs[row.question_id]=row.duration_ms
  }
  for (const row of signals.rows) {
    const a=byAttempt.get(row.attempt_id)
    if (a && a.events.length < 200) a.events.push({kind:row.kind, at:row.recorded_at})
  }
  return {attempts: result.rows.map(row => ({...row.payload, activity:byAttempt.get(row.payload.attemptId) || null}))}
}

const validId = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{10,100}$/.test(v)
function makeAttempt(body, ip, quiz, quizKey) {
  const now = new Date().toISOString()
  return {
    attemptId: body.attemptId, visitorId: body.visitorId, quizKey,
    quizTitle: String(quiz.title || quizKey).slice(0, 200),
    totalQuestions: quiz.questions.filter(q => q.type !== 'explanation').length, pages: quiz.questions, visited: {}, startedAt: now, lastSeenAt: now,
    completedAt: null, firstIp: ip, lastIp: ip, answers: {},
  }
}
async function persistAttempt(body, ip, quiz, quizKey, answerInfo = null) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // If start and answer arrive out of order, the answer can still create its
    // attempt. Retried events remain idempotent because attempt_id is unique.
    const initial = makeAttempt(body, ip, quiz, quizKey)
    await client.query(`INSERT INTO homework_attempts
      (attempt_id, visitor_id, quiz_key, started_at, payload)
      VALUES ($1, $2, $3, $4, $5::jsonb)
      ON CONFLICT (attempt_id) DO NOTHING`, [
      body.attemptId, body.visitorId, quizKey, initial.startedAt,
      JSON.stringify(initial),
    ])
    const existing = await client.query(
      'SELECT payload FROM homework_attempts WHERE attempt_id = $1 FOR UPDATE',
      [body.attemptId],
    )
    const attempt = existing.rows[0]?.payload
    if (!attempt || attempt.visitorId !== body.visitorId || attempt.quizKey !== quizKey) {
      throw error(403, 'Attempt mismatch')
    }
    attempt.lastSeenAt = new Date().toISOString()
    attempt.lastIp = ip
    attempt.pages ||= quiz.questions
    attempt.visited ||= {}
    if (answerInfo && !attempt.completedAt) {
      const next = attempt.pages.find(q => q.type === 'explanation' ? !attempt.visited[q.id] : !attempt.answers[q.id])
      if (next && String(next.id) === answerInfo.questionId && next.type === 'explanation') {
        attempt.visited[next.id] = true
      } else if (next && String(next.id) === answerInfo.questionId && !attempt.answers[answerInfo.questionId]) {
      attempt.answers[answerInfo.questionId] = {
        correct: answerInfo.correct, answeredAt: new Date().toISOString(),
        submittedAnswer: answerInfo.submittedAnswer,
        expectedAnswer: answerInfo.expectedAnswer,
        statement: answerInfo.statement,
        order: answerInfo.order,
      }
      }
      if (attempt.pages.every(q => q.type === 'explanation' ? attempt.visited[q.id] : attempt.answers[q.id])) {
        attempt.completedAt = new Date().toISOString()
      }
    }
    await client.query('UPDATE homework_attempts SET payload = $2::jsonb WHERE attempt_id = $1', [
      body.attemptId, JSON.stringify(attempt),
    ])
    await client.query('COMMIT')
    return attempt
  } catch (e) {
    try { await client.query('ROLLBACK') } catch (rollbackError) { console.error('Rollback failed:', rollbackError) }
    throw e
  } finally {
    client.release()
  }
}

function summary(db) {
  const attempts = db.attempts.map(attempt => {
    const answers = Object.entries(attempt.answers).map(([questionId, answer]) => ({ questionId, ...answer }))
    const score = answers.filter(a => a.correct).length
    return {
      attemptId: attempt.attemptId, visitorId: attempt.visitorId,
      ip: attempt.lastIp, firstIp: attempt.firstIp,
      quizKey: attempt.quizKey, quizTitle: attempt.quizTitle,
      startedAt: attempt.startedAt, lastSeenAt: attempt.lastSeenAt,
      completedAt: attempt.completedAt, totalQuestions: attempt.totalQuestions,
      answeredCount: answers.length, score, activity: attempt.activity ?? null,
      answers: answers.sort((a, b) => a.order - b.order),
    }
  }).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  return { attempts, retentionDays: RETENTION_DAYS }
}
function csvField(value) {
  let str = String(value ?? '')
  if (/^[\s]*[=+@-]/.test(str)) str = "'" + str // Spreadsheet formula injection defense.
  return `"${str.replaceAll('"', '""')}"`
}
function toCsv(attempts) {
  const cols = ['Date de début', 'Date de fin', 'Statut', 'Adresse IP', 'ID navigateur',
    'Devoir', 'Réponses', 'Questions', 'Score', 'Pourcentage', 'Détail des réponses', 'Onglets masqués', 'Pertes de focus', 'Temps hors quiz (s)', 'Temps actif par question (s)']
  const rows = attempts.map(a => [a.startedAt, a.completedAt || '', a.completedAt ? 'Terminé' : 'En cours',
    a.ip, a.visitorId, a.quizTitle, a.answeredCount, a.totalQuestions, a.score,
    a.totalQuestions ? Math.round(100 * a.score / a.totalQuestions) : 0,
    a.answers.map(x => `Q${x.order}: ${x.submittedAnswer ?? 'non conservée'} / ${x.expectedAnswer ?? '?'} (${x.correct ? 'juste' : 'faux'})`).join(' | '), a.activity?.tabCount ?? '', a.activity?.windowCount ?? '', a.activity ? Math.round(a.activity.awayMs/1000) : '', Object.entries(a.activity?.questionMs || {}).map(([id,ms])=>`${id}: ${Math.round(ms/1000)}`).join(' | ')])
  return '\ufeff' + [cols, ...rows].map(row => row.map(csvField).join(',')).join('\r\n')
}
const MIME = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8',
  '.mp4':'video/mp4','.webm':'video/webm','.gif':'image/gif','.png':'image/png',
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon',
  '.woff':'font/woff','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8'}
function serveFile(req, res, pathname) {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw error(503, 'Run npm run build first (dist/ not found)')
  let decoded
  try { decoded = decodeURIComponent(pathname) } catch { throw error(400, 'Bad URL') }
  const relative = decoded === '/' ? '/index.html' : decoded
  const requested = path.resolve(DIST, '.' + relative)
  if (requested !== DIST && !requested.startsWith(DIST + path.sep)) throw error(403, 'Forbidden path')
  const target = fs.existsSync(requested) && fs.statSync(requested).isFile() ? requested : path.join(DIST, 'index.html')
  const stat = fs.statSync(target)
  const mime = MIME[path.extname(target)] || 'application/octet-stream'
  const headers = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': target.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600' }
  let start = 0, end = stat.size - 1, status = 200
  const range = req.headers.range
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(range))
    if (!match) { res.writeHead(416, {'Content-Range': `bytes */${stat.size}`}); return res.end() }
    if (match[1] === '' && match[2] === '') { res.writeHead(416); return res.end() }
    if (match[1] === '') {
      const suffix = Number(match[2]); start = Math.max(0, stat.size - suffix)
    } else start = Number(match[1])
    if (match[1] !== '' && match[2] !== '') end = Number(match[2])
    if (start >= stat.size || end < start) { res.writeHead(416, {'Content-Range': `bytes */${stat.size}`}); return res.end() }
    end = Math.min(end, stat.size - 1); status = 206
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`
  }
  headers['Content-Length'] = end - start + 1
  res.writeHead(status, headers)
  if (req.method === 'HEAD') return res.end()
  fs.createReadStream(target, { start, end }).pipe(res)
}
async function handle(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  const {pathname,searchParams} = new URL(req.url || '/', 'http://placeholder.local')
  const method = req.method || 'GET'
  if (pathname.startsWith('/api/')) {
    if (method === 'POST' && !sameOrigin(req)) throw error(403, 'Cross-origin request rejected')
    if (pathname === '/api/health' && method === 'GET') return json(res, 200, {ok:true})
    if (pathname === '/api/admin/status' && method === 'GET') return json(res, 200, {loggedIn:authorized(req)})
    if (pathname === '/api/admin/login' && method === 'POST') {
      const ip = getIp(req)
      rateLimit(loginFailures, `login:${ip}`, 10, 15 * 60_000)
      const body = await readBody(req)
      if (typeof body?.password !== 'string' || !equalSecret(body.password, PASSWORD)) throw error(401, 'Incorrect password')
      loginFailures.delete(`login:${ip}`)
      const token = crypto.randomBytes(32).toString('hex')
      sessions.set(sha(token), Date.now() + SESSION_MS)
      return json(res, 200, {ok:true}, {'Set-Cookie':[sessionCookie(token, 43200), 'jurassic_admin=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0'+(IS_PRODUCTION?'; Secure':'')]})
    }
    if (pathname === '/api/admin/logout' && method === 'POST') {
      const token = cookies(req).jurassic_admin
      if (token) sessions.delete(sha(token))
      return json(res, 200, {ok:true}, {'Set-Cookie':[sessionCookie('', 0), 'jurassic_admin=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0'+(IS_PRODUCTION?'; Secure':'')]})
    }
    if (pathname === '/api/admin/results' && method === 'GET') {
      requireAdmin(req)
      const db = await getDb()
      return json(res, 200, summary(db))
    }
    if (pathname === '/api/admin/export.csv' && method === 'GET') {
      requireAdmin(req)
      const db = await getDb()
      res.writeHead(200, {'Content-Type':'text/csv; charset=utf-8','Cache-Control':'no-store',
        'Content-Disposition':'attachment; filename="jurassic-maths-statistiques.csv"'})
      return res.end(toCsv(summary(db).attempts))
    }
    if (pathname === '/api/admin/pages' && method === 'GET') {
      requireAdmin(req)
      const {quiz,quizKey}=readQuiz(searchParams.get('topic')??undefined)
      return json(res, 200, {pages:teacherPages.get(quizKey)||[], questions:quiz.questions.filter(q => q.type !== 'explanation').map(q => ({id:q.id, statement:q.statement}))})
    }
    if (pathname === '/api/admin/pages' && method === 'POST') {
      requireAdmin(req)
      const {pages,quizKey:requestedKey} = await readBody(req)
      const {quiz,quizKey}=readQuiz(requestedKey)
      const ids = new Set(quiz.questions.filter(q => q.type !== 'explanation').map(q => String(q.id)))
      if (!Array.isArray(pages) || pages.length > 100 || pages.some(p => !p || !validId(p.id) || !p.id.startsWith('page-') || !ids.has(p.anchor) || !['before','after'].includes(p.position) || typeof p.statement !== 'string' || !p.statement.trim() || p.statement.length > 8000) || new Set(pages.map(p => p.id)).size !== pages.length) throw error(400,'Pages invalides')
      const clean = pages.map(({id,anchor,position,statement}) => ({id,anchor,position,statement}))
      await pool.query("INSERT INTO homework_settings(key,value) VALUES ($1,$2::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",['pages:'+quizKey,JSON.stringify(clean)])
      teacherPages.set(quizKey,clean)
      return json(res,200,{ok:true})
    }
    if (pathname === '/api/quiz/session' && method === 'POST') {
      const ip = getIp(req), body = await readBody(req)
      if (!validId(body.visitorId)) throw error(400,'Invalid visitor')
      rateLimit(writeBudgets, `writes:${ip}`, 240, 15 * 60_000)
      const {quiz,quizKey} = readQuiz(body.quizKey)
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[quizKey])
        const found = await client.query(`SELECT payload FROM homework_attempts WHERE quiz_key=$1 AND started_at >= NOW() - ($4::integer * INTERVAL '1 day') AND (visitor_id=$2 OR payload->>'lastIp'=$3 OR payload->>'firstIp'=$3) ORDER BY (visitor_id=$2) DESC, started_at DESC LIMIT 1 FOR UPDATE`,[quizKey,body.visitorId,ip,RETENTION_DAYS])
        let attempt = body.restart === true ? undefined : found.rows[0]?.payload
        if (!attempt) {
          attempt = makeAttempt({...body,attemptId:crypto.randomUUID()},ip,quiz,quizKey)
          await client.query('INSERT INTO homework_attempts(attempt_id,visitor_id,quiz_key,payload) VALUES ($1,$2,$3,$4::jsonb)',[attempt.attemptId,attempt.visitorId,quizKey,JSON.stringify(attempt)])
        } else {
          attempt.pages ||= quiz.questions.filter(q => q.type !== 'explanation')
          attempt.visited ||= {}
          attempt.lastIp=ip; attempt.lastSeenAt=new Date().toISOString()
          await client.query('UPDATE homework_attempts SET payload=$2::jsonb WHERE attempt_id=$1',[attempt.attemptId,JSON.stringify(attempt)])
        }
        await client.query('COMMIT')
        return json(res,200,{quiz:{...quiz,questions:attempt.pages},attemptId:attempt.attemptId,quizKey,answers:attempt.answers,visited:attempt.visited})
      } catch(e) { await client.query('ROLLBACK'); throw e } finally {client.release()}
    }
    if (pathname === '/api/quiz/activity' && method === 'POST') {
      const ip=getIp(req), body=await readBody(req)
      if (!body || !validId(body.attemptId) || !validId(body.visitorId) || !validId(body.eventId) ||
          !['tab','window','away','question'].includes(body.kind) || !Number.isInteger(body.durationMs) ||
          body.durationMs<0 || body.durationMs>86400000 ||
          (['tab','window'].includes(body.kind) && body.durationMs!==0)) throw error(400,'Invalid activity')
      const result=await pool.query('SELECT payload FROM homework_attempts WHERE attempt_id=$1',[body.attemptId])
      const a=result.rows[0]?.payload
      if (!a || (a.visitorId!==body.visitorId && a.lastIp!==ip && a.firstIp!==ip)) throw error(403,'Attempt mismatch')
      rateLimit(activityBudgets, `activity:${body.attemptId}`, 300, 15*60_000)
      if (body.kind==='question' && !(a.pages || readQuiz(a.quizKey).quiz.questions).some(q=>q.type!=='explanation' && String(q.id)===body.questionId)) throw error(400,'Invalid question')
      await pool.query(`INSERT INTO homework_activity(event_id,attempt_id,kind,question_id,duration_ms)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT(event_id) DO NOTHING`,
        [body.eventId,body.attemptId,body.kind,body.kind==='question'?body.questionId:null,body.durationMs])
      return json(res,200,{ok:true})
    }
    if (pathname === '/api/quiz/advance' && method === 'POST') {
      const ip=getIp(req), body=await readBody(req)
      rateLimit(writeBudgets, `writes:${ip}`, 240, 15 * 60_000)
      if (!validId(body.visitorId) || !validId(body.attemptId)) throw error(400,'Invalid identity')
      const result=await pool.query('SELECT payload FROM homework_attempts WHERE attempt_id=$1',[body.attemptId])
      const a=result.rows[0]?.payload
      if (!a || (a.visitorId !== body.visitorId && a.lastIp !== ip && a.firstIp !== ip)) throw error(403,'Attempt mismatch')
      const quizKey=a.quizKey
      if(body.quizKey!==undefined && body.quizKey!==quizKey) throw error(403,'Attempt mismatch')
      const pages=a.pages || readQuiz(quizKey).quiz.questions
      const quiz={title:a.quizTitle,questions:pages}
      const q=pages.find(q=>String(q.id)===body.questionId)
      if (!q || (q.type !== 'explanation' && (typeof body.answer !== 'string' || !body.answer.trim() || body.answer.length>120))) throw error(400,'Invalid answer')
      const attempt=await persistAttempt({...body,visitorId:a.visitorId},ip,{...quiz,questions:pages},quizKey,{questionId:String(q.id),order:pages.filter(x=>x.type!=='explanation').indexOf(q)+1,correct:q.type==='explanation'?false:isAnswerCorrect(body.answer,q),submittedAnswer:body.answer,expectedAnswer:q.answer,statement:q.statement})
      return json(res,200,{answers:attempt.answers,visited:attempt.visited})
    }
    throw error(404, 'API endpoint not found')
  }
  if (method !== 'GET' && method !== 'HEAD') throw error(405, 'Method not allowed')
  const cleanPath = pathname.replace(/\/$/, '')
  if (cleanPath === '/test') {
    res.writeHead(302, {'Location':'/admin/test'+(searchParams.size?'?'+searchParams.toString():''), 'Cache-Control':'no-store'})
    return res.end()
  }
  if (cleanPath === '/admin/test' && !authorized(req)) {
    res.writeHead(302, {'Location':'/admin', 'Cache-Control':'no-store'})
    return res.end()
  }
  return serveFile(req, res, pathname)
}

const server = http.createServer((req, res) => {
  Promise.resolve(handle(req, res)).catch(e => {
    const status = e.status || 500
    if (status === 500) console.error(e)
    if (!res.headersSent) json(res, status, {error:status === 500 ? 'Internal server error' : e.message})
    else res.end()
  })
})
// Initialize the schema before accepting visits. No separate migrations needed.
async function startServer() {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { await initDb(); break }
    catch (e) {
      console.error(`Neon initialization attempt ${attempt}/3 failed:`, e.message)
      if (attempt === 3) { await pool.end(); process.exitCode = 1; return }
      await new Promise(resolve => setTimeout(resolve, 2000 * attempt))
    }
  }
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Jurassic Maths + Neon dashboard listening on http://localhost:${PORT}`)
    console.log(`Neon PostgreSQL connected; retention: ${RETENTION_DAYS} days`)
  })
}
void startServer()
