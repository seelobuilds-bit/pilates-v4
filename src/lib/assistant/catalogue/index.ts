import { STUDIO_ACTIONS, type StudioActionEntry } from "./actions"
import { STUDIO_GLOSSARY } from "./glossary"

export { STUDIO_ACTIONS, type StudioActionEntry, type StudioActionRisk } from "./actions"
export { STUDIO_GLOSSARY, STUDIO_PAGES } from "./glossary"

// Simple word search over the catalogue, so Breeze can find the right action or term from what
// the owner typed. Pure functions: no database, no network.

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "could", "do", "for", "from", "i", "in", "is", "it",
  "me", "my", "of", "on", "or", "our", "please", "should", "so", "that", "the", "their", "them", "this", "to",
  "up", "us", "we", "what", "will", "with", "would", "you", "your", "want", "need", "just", "some", "all",
])

type Glossary = (typeof STUDIO_GLOSSARY)[number]

/** Lower-case words, without stop words and punctuation; a trailing plural "s" is dropped. */
function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map(stem)
}

function stem(word: string) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1)
  return word
}

function countHits(queryWords: string[], fieldWords: string[]) {
  if (fieldWords.length === 0) return 0
  const set = new Set(fieldWords)
  let hits = 0
  for (const word of queryWords) if (set.has(word)) hits += 1
  return hits
}

/** How much of `fieldWords` the query covers (0..1). */
function share(queryWords: string[], fieldWords: string[]) {
  if (fieldWords.length === 0) return 0
  const query = new Set(queryWords)
  return fieldWords.filter((word) => query.has(word)).length / fieldWords.length
}

function scoreAction(entry: StudioActionEntry, queryWords: string[]) {
  // "client.credits.addMembership" -> client, credit, add, membership
  const idWords = tokens(entry.id.replace(/[._]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2"))
  const nameWords = tokens(entry.name)
  const phrases = entry.words.map(tokens)
  const known = new Set([...idWords, ...nameWords, ...phrases.flat()])
  // 1. How many of the owner's words this action knows at all.
  const coverage = queryWords.filter((word) => known.has(word)).length / queryWords.length
  if (coverage === 0 && countHits(queryWords, tokens(entry.changes)) === 0) return 0
  // 2. How exactly the action matches: its id and name are short, so an action whose id and name
  //    are mostly the owner's words beats a longer one that merely contains them.
  let bestPhrase = 0
  for (const phrase of phrases) bestPhrase = Math.max(bestPhrase, share(queryWords, phrase))
  let score =
    coverage * 10 +
    share(queryWords, idWords) * 6 +
    share(queryWords, nameWords) * 3 +
    bestPhrase * 3 +
    countHits(queryWords, tokens(entry.changes)) * 0.5 +
    countHits(queryWords, tokens(entry.page)) * 0.25
  // Actions Breeze must not run sink below ones it can (but are still found, so Breeze can say
  // where the owner does it themselves).
  if (entry.notForBreeze) score = Math.max(0.01, score - 2)
  return score
}

/** The catalogue actions that best match the owner's words, best first. */
export function findStudioActions(words: string, limit = 8): StudioActionEntry[] {
  const queryWords = tokens(words)
  if (queryWords.length === 0) return []
  return STUDIO_ACTIONS.map((entry, index) => ({ entry, index, score: scoreAction(entry, queryWords) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map((row) => row.entry)
}

function scoreTerm(entry: Glossary, queryWords: string[]) {
  const termWords = tokens(entry.term)
  const alsoWords = entry.also.map(tokens)
  let score = countHits(queryWords, termWords) * 5
  for (const words of alsoWords) score += countHits(queryWords, words) * 3
  score += countHits(queryWords, tokens(entry.means))
  // A query that is exactly the term or one of its other names wins outright.
  const joined = queryWords.join(" ")
  if (joined === termWords.join(" ") || alsoWords.some((words) => words.join(" ") === joined)) score += 10
  return score
}

/** The glossary terms that best match the owner's words, best first. */
export function findGlossary(words: string, limit = 6): Glossary[] {
  const queryWords = tokens(words)
  if (queryWords.length === 0) return []
  return STUDIO_GLOSSARY.map((entry, index) => ({ entry, index, score: scoreTerm(entry, queryWords) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map((row) => row.entry)
}
