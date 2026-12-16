import { formatDate, SHOP_TIME_ZONE } from '../../src/common/dates'

describe('formatDate', () => {
  test('uses the shop time zone', () => {
    expect(SHOP_TIME_ZONE).toBe('Europe/Stockholm')
  })

  // 23:30 UTC is already the next day in Stockholm (UTC+1 in March)
  test('shows the day in Stockholm, not in UTC', () => {
    expect(formatDate(new Date('2026-03-10T23:30:00Z'))).toBe('11 March 2026')
  })

  // Summer time: UTC+2
  test('follows summer time', () => {
    expect(formatDate(new Date('2026-07-31T22:30:00Z'))).toBe('1 August 2026')
  })
})
