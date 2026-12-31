// What a check of "Read straight from Postgres" found, put together by reason (see DirectData.tsx).
export interface Problem { app: string; page: string; block: string; text: string }
export interface ProblemGroup { text: string; list: (Problem & { about: string })[] }

/**
 * One group for each reason, the biggest first. Reasons that differ only in the names they quote are one reason: the group's
 * text then has “…” in place of the names, and each problem says which names it is about.
 */
export function groupProblems(problems: Problem[]): ProblemGroup[] {
  const groups = new Map<string, Problem[]>()
  for (const p of problems) { const k = p.text.replace(/“[^”]*”/g, '“…”'); groups.set(k, [...(groups.get(k) ?? []), p]) }
  return [...groups].map(([k, list]) => {
    const same = list.every((p) => p.text === list[0].text)
    return { text: same ? list[0].text : k, list: list.map((p) => ({ ...p, about: same ? '' : (p.text.match(/“[^”]*”/g) ?? []).join(', ') })) }
  }).sort((a, b) => b.list.length - a.list.length)
}
