import type { DailyQuiz, QuizDatabase } from '../types/quiz'
export type CatalogEntry = {quiz:DailyQuiz;key:string;topic:boolean;section:string;subject:string}
export function buildCatalog(files: [string, QuizDatabase][]): CatalogEntry[]
