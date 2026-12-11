import type { DailyQuiz, QuizDatabase } from '../types/quiz'
import { buildCatalog } from './buildCatalog.mjs'
export const quizKey = (quiz: DailyQuiz) => typeof quiz.id === 'string' && quiz.id.trim() ? quiz.id : quiz.title
const files = import.meta.glob<QuizDatabase>('../data/**/*.json', {eager:true, import:'default'})
export const catalog = buildCatalog(Object.entries(files).sort(([a],[b])=>a.localeCompare(b)))
export const findQuiz = (key: string) => catalog.find(entry=>entry.key===key)?.quiz
export const quizUrl = (key: string, test=false) => `${test?'/admin/test':'/quiz'}?topic=${encodeURIComponent(key)}`
