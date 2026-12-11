// Shared by Vite and the grading server. Folder selects section; topic selects subject.
export function buildCatalog(files) {
  const entries = []
  const keyOf = q => typeof q.id === 'string' && q.id.trim() ? q.id : q.title
  const groups = new Map()
  for (const [file, data] of files) {
    const section = file.replaceAll('\\', '/').split('/').at(-2)
    if (!Array.isArray(data.quizzes)) throw Error(`Invalid quizzes: ${file}`)
    for (const quiz of data.quizzes) {
      if (section === 'legacy') { entries.push({quiz,key:keyOf(quiz),topic:false,section,subject:quiz.topic || keyOf(quiz)}); continue }
      if (!['theory','exercice_new','exercice_old'].includes(section)) continue
      for (const q of quiz.questions) {
        const subject = q.topic || quiz.topic
        if (!subject) throw Error(`Missing topic: ${file} / ${q.id}`)
        if ((section === 'theory') !== (q.type === 'explanation')) throw Error(`Wrong question type: ${file} / ${q.id}`)
        const groupKey = `${section}:${subject}`
        if (!groups.has(groupKey)) groups.set(groupKey,{section,subject,quiz:{...quiz,topic:subject,questions:[]}})
        const list=groups.get(groupKey).quiz.questions
        if (list.some(x=>x.id===q.id)) throw Error(`Duplicate question ID: ${groupKey} / ${q.id}`)
        list.push(q)
      }
    }
  }
  for (const entry of groups.values()) {
    const {section,subject,quiz}=entry
    const key=section==='theory'?`theory-${subject}`:section==='exercice_old'?`archive-${subject}`:(quiz.id === subject ? subject : `${subject}-${quiz.date}`)
    const lessons=subject==='thales'?['thales-paralleles','thales-proportions','thales-theoreme'].flatMap(s=>groups.get(`theory:${s}`)?.quiz.questions || []):groups.get(`theory:${subject}`)?.quiz.questions || []
    const questions=section==='exercice_new'?[...lessons,...quiz.questions]:quiz.questions
    entries.push({...entry,key,topic:section==='exercice_new',quiz:{...quiz,id:key,questions}})
  }
  // Active folders take precedence over compatibility copies.
  const unique=new Map(entries.map(e=>[e.key,e]))
  return [...unique.values()]
}
