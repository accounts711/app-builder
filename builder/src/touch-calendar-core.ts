// The calendar for fingers (CalendarBlock on touch): which day is open, how many dots a day shows, and when an entry is, in words.
// Free of React and of the browser's language where it matters, so it can be tested on its own.
const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** The day whose entries are listed: the one tapped, else today when it is in the month shown, else that month's first day on the grid. */
export function openDay(days: Date[], month: Date, today: Date, tapped?: Date): Date {
  const mine = days.filter((d) => d.getMonth() === month.getMonth() && d.getFullYear() === month.getFullYear())
  return (tapped && days.find((d) => same(d, tapped))) || mine.find((d) => same(d, today)) || mine[0] || days[0]
}

/** Up to four dots; a fuller day shows three and "+N", so every dot stays big enough to see. */
export const dotsFor = <T>(list: T[], max = 4): { dots: T[]; more: number } => (list.length <= max ? { dots: list, more: 0 } : { dots: list.slice(0, max - 1), more: list.length - max + 1 })

export interface When { start: Date; startTime: boolean; end?: Date; endTime?: boolean }
/** "10:00 to 12:00", "10:00", or for more days "Wed 30 Dec, 10:00 to Fri 1 Jan, 16:00". Nothing for a single day with no time. */
export function whenText({ start, startTime, end, endTime }: When, showTime = true, lang?: string): string {
  const time = (d: Date) => d.toLocaleTimeString(lang ?? [], { hour: 'numeric', minute: '2-digit' })
  const day = (d: Date) => d.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/,/g, '')
  const at = showTime && startTime ? time(start) : '', to = showTime && endTime && end ? time(end) : ''
  if (!end || end <= start || same(start, end)) return at && to && end! > start ? `${at} to ${to}` : at
  return `${day(start)}${at && ', ' + at} to ${day(end)}${to && ', ' + to}`
}
