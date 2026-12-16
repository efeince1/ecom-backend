/**
 * Every date the shop shows is in the shop's own time zone, wherever the code runs:
 * Render runs in UTC. Without it, an order paid at 00:30 in Stockholm would show the day before.
 * Same rule as in ecom-app.
 */
export const SHOP_TIME_ZONE = 'Europe/Stockholm'

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: SHOP_TIME_ZONE,
})

/** "11 March 2026" */
export function formatDate(date: Date): string {
  return dateFormat.format(date)
}
