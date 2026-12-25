/**
 * China's statutory holidays as its State Council announces them for a year, for the hours in which DeepSeek charges less.
 * 2027: gov.cn/zhengce/content/202611/content_7085101.htm. A later year is added with its announcement.
 */
const spans: readonly (readonly [first: string, last: string])[] = [
  ['2026-01-01', '2026-01-03'], ['2026-02-15', '2026-02-23'], ['2026-04-04', '2026-04-06'], ['2026-05-01', '2026-05-05'],
  ['2026-06-19', '2026-06-21'], ['2026-09-25', '2026-09-27'], ['2026-10-01', '2026-10-07'],
  ['2027-01-01', '2027-01-03'], ['2027-02-05', '2027-02-13'], ['2027-04-03', '2027-04-05'], ['2027-05-01', '2027-05-05'],
  ['2027-06-09', '2027-06-09'], ['2027-09-15', '2027-09-15'], ['2027-10-01', '2027-10-07'],
]

/** @param day A day in China, as `yyyy-mm-dd`.
 * @returns Whether it is a statutory holiday.
 */
export function isHoliday(day: string): boolean {
  return spans.some(([first, last]) => day >= first && day <= last)
}
