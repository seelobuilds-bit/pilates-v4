import assert from 'node:assert/strict'
import {
  DEFAULT_MOBILE_ALLOWED_DAY_PRESETS,
  DEFAULT_ENTITY_ALLOWED_DAY_PRESETS,
  DEFAULT_ENTITY_REPORT_PERIOD_DAYS,
  DEFAULT_REPORT_PERIOD_DAYS,
  MAX_REPORT_PERIOD_DAYS,
  buildReportRangePayload,
  parseReportDays,
  resolveDefaultEntityReportDateRange,
  resolveDefaultMobileReportRange,
  resolveDefaultStudioReportRange,
  resolveEntityReportDateRange,
  resolveReportRange,
} from '../../src/lib/reporting/date-range'

function sameUtcDate(actual: Date, expected: string) {
  const iso = actual.toISOString().slice(0, 10)
  assert.equal(iso, expected)
}

function run() {
  assert.equal(parseReportDays(undefined, { defaultDays: 30 }), 30)
  assert.equal(parseReportDays('not-a-number', { defaultDays: 30 }), 30)
  assert.equal(parseReportDays('400', { defaultDays: 30, maxDays: 365 }), 365)
  assert.equal(parseReportDays('0', { defaultDays: 30, maxDays: 365 }), 1)
  assert.equal(parseReportDays('30', { defaultDays: 7, allowedDays: [7, 30, 90] }), 30)
  assert.equal(parseReportDays('365', { defaultDays: 7, allowedDays: [7, 30, 90] }), 7)

  const custom = resolveReportRange(
    { startDate: '2026-03-01', endDate: '2026-03-03' },
    { defaultDays: 30, maxDays: 365 }
  )
  assert.equal(custom.days, 3)
  sameUtcDate(custom.startDate, '2026-03-01')
  sameUtcDate(custom.responseEndDate, '2026-03-03')
  sameUtcDate(custom.reportEndDate, '2026-03-04')
  sameUtcDate(custom.previousStartDate, '2026-02-26')

  const invalidRange = resolveReportRange(
    { startDate: '2026-03-03', endDate: '2026-03-01', days: '90' },
    { defaultDays: 30, allowedDays: [7, 30, 90] }
  )
  assert.equal(invalidRange.days, 90)

  const missingEnd = resolveReportRange(
    { startDate: '2026-03-01', endDate: null, days: '7' },
    { defaultDays: 30, allowedDays: [7, 30, 90] }
  )
  assert.equal(missingEnd.days, 7)

  const fixedNow = new Date('2026-03-03T15:30:00.000Z')
  const oneDayPreset = resolveReportRange(
    { days: '1' },
    { defaultDays: 30, maxDays: 365, now: fixedNow }
  )
  assert.equal(oneDayPreset.days, 1)
  assert.equal(oneDayPreset.startDate.getUTCHours(), 0)
  assert.equal(oneDayPreset.startDate.getUTCMinutes(), 0)
  sameUtcDate(oneDayPreset.startDate, '2026-03-03')
  assert.equal(oneDayPreset.reportEndDate.toISOString(), '2026-03-04T00:00:00.000Z')
  assert.equal(oneDayPreset.responseEndDate.toISOString(), '2026-03-03T00:00:00.000Z')
  assert.equal(oneDayPreset.previousStartDate.toISOString(), '2026-03-02T00:00:00.000Z')

  const sevenDayPreset = resolveReportRange(
    { days: '7' },
    { defaultDays: 30, maxDays: 365, now: fixedNow }
  )
  assert.equal(sevenDayPreset.days, 7)
  assert.equal(sevenDayPreset.startDate.getUTCHours(), 0)
  sameUtcDate(sevenDayPreset.startDate, '2026-02-25')
  sameUtcDate(sevenDayPreset.previousStartDate, '2026-02-18')

  const matchingCustomRange = resolveReportRange(
    { startDate: '2026-02-25', endDate: '2026-03-03' },
    { defaultDays: 30, maxDays: 365, now: fixedNow }
  )
  assert.equal(sevenDayPreset.startDate.toISOString(), matchingCustomRange.startDate.toISOString())
  assert.equal(sevenDayPreset.reportEndDate.toISOString(), matchingCustomRange.reportEndDate.toISOString())
  assert.equal(sevenDayPreset.previousStartDate.toISOString(), matchingCustomRange.previousStartDate.toISOString())

  const summerNow = new Date('2026-06-11T15:30:00.000Z')
  const summerSevenDayPreset = resolveReportRange(
    { days: '7' },
    { defaultDays: 30, maxDays: 365, now: summerNow }
  )
  const summerMatchingCustomRange = resolveReportRange(
    { startDate: '2026-06-05', endDate: '2026-06-11' },
    { defaultDays: 30, maxDays: 365, now: summerNow }
  )
  assert.equal(summerSevenDayPreset.startDate.toISOString(), summerMatchingCustomRange.startDate.toISOString())
  assert.equal(summerSevenDayPreset.reportEndDate.toISOString(), summerMatchingCustomRange.reportEndDate.toISOString())
  assert.equal(summerSevenDayPreset.previousStartDate.toISOString(), summerMatchingCustomRange.previousStartDate.toISOString())

  const londonToday = resolveReportRange(
    { days: '1' },
    { defaultDays: 30, maxDays: 365, now: new Date('2026-07-02T12:00:00.000Z'), timeZone: 'Europe/London' }
  )
  assert.equal(londonToday.days, 1)
  assert.equal(londonToday.startDate.toISOString(), '2026-07-01T23:00:00.000Z')
  assert.equal(londonToday.reportEndDate.toISOString(), '2026-07-02T23:00:00.000Z')
  assert.equal(londonToday.previousStartDate.toISOString(), '2026-06-30T23:00:00.000Z')

  const londonCustom = resolveReportRange(
    { startDate: '2026-07-02', endDate: '2026-07-02' },
    { defaultDays: 30, maxDays: 365, timeZone: 'Europe/London' }
  )
  assert.equal(londonCustom.days, 1)
  assert.equal(londonCustom.startDate.toISOString(), '2026-07-01T23:00:00.000Z')
  assert.equal(londonCustom.reportEndDate.toISOString(), '2026-07-02T23:00:00.000Z')

  const londonLastSeven = resolveReportRange(
    { days: '7' },
    { defaultDays: 30, maxDays: 365, now: new Date('2026-07-02T12:00:00.000Z'), timeZone: 'Europe/London' }
  )
  const londonMatchingCustomSeven = resolveReportRange(
    { startDate: '2026-06-26', endDate: '2026-07-02' },
    { defaultDays: 30, maxDays: 365, timeZone: 'Europe/London' }
  )
  assert.equal(londonLastSeven.startDate.toISOString(), londonMatchingCustomSeven.startDate.toISOString())
  assert.equal(londonLastSeven.reportEndDate.toISOString(), londonMatchingCustomSeven.reportEndDate.toISOString())
  assert.equal(londonLastSeven.previousStartDate.toISOString(), londonMatchingCustomSeven.previousStartDate.toISOString())

  const entityCustom = resolveEntityReportDateRange(
    new URLSearchParams({ startDate: '2026-03-01', endDate: '2026-03-03' }),
    { defaultDays: 30, allowedDays: [7, 30, 90] }
  )
  assert.equal(entityCustom.days, 3)
  sameUtcDate(entityCustom.startDate, '2026-03-01')
  assert.equal(entityCustom.endDate.toISOString(), '2026-03-03T23:59:59.999Z')

  const entityPreset = resolveEntityReportDateRange(
    new URLSearchParams({ days: '7' }),
    { defaultDays: 30, allowedDays: [7, 30, 90] }
  )
  assert.equal(entityPreset.days, 7)
  assert.equal(entityPreset.startDate.getUTCHours(), 0)
  assert.equal(entityPreset.startDate.getUTCMinutes(), 0)

  const entitySummerPreset = resolveEntityReportDateRange(
    new URLSearchParams({ days: '7' }),
    { defaultDays: 30, allowedDays: [7, 30, 90], now: summerNow }
  )
  const entitySummerCustom = resolveEntityReportDateRange(
    new URLSearchParams({ startDate: '2026-06-05', endDate: '2026-06-11' }),
    { defaultDays: 30, allowedDays: [7, 30, 90], now: summerNow }
  )
  assert.equal(entitySummerPreset.startDate.toISOString(), entitySummerCustom.startDate.toISOString())
  assert.equal(entitySummerPreset.endDate.toISOString(), entitySummerCustom.endDate.toISOString())

  const entityDefaultPreset = resolveDefaultEntityReportDateRange(new URLSearchParams())
  assert.equal(entityDefaultPreset.days, DEFAULT_ENTITY_REPORT_PERIOD_DAYS)

  const entityDefaultInvalidDays = resolveDefaultEntityReportDateRange(new URLSearchParams({ days: '365' }))
  assert.equal(entityDefaultInvalidDays.days, DEFAULT_ENTITY_REPORT_PERIOD_DAYS)

  const defaultAllowed = Array.from(DEFAULT_ENTITY_ALLOWED_DAY_PRESETS)
  const entityDefaultAllowed = resolveDefaultEntityReportDateRange(
    new URLSearchParams({ days: String(defaultAllowed[0]) })
  )
  assert.equal(entityDefaultAllowed.days, defaultAllowed[0])

  const studioDefault = resolveDefaultStudioReportRange({})
  assert.equal(studioDefault.days, DEFAULT_REPORT_PERIOD_DAYS)

  const studioMaxBound = resolveDefaultStudioReportRange({ days: '999' })
  assert.equal(studioMaxBound.days, MAX_REPORT_PERIOD_DAYS)

  const mobileDefault = resolveDefaultMobileReportRange({})
  assert.equal(mobileDefault.days, DEFAULT_REPORT_PERIOD_DAYS)

  const mobileAllowed = Array.from(DEFAULT_MOBILE_ALLOWED_DAY_PRESETS)
  const mobileAllowedRange = resolveDefaultMobileReportRange({ days: String(mobileAllowed[0]) })
  assert.equal(mobileAllowedRange.days, mobileAllowed[0])

  // The iPhone app's "Today" button asks for 1 day and must get today only, not the 30-day default.
  const mobileTodayRange = resolveDefaultMobileReportRange({ days: '1' })
  assert.equal(mobileTodayRange.days, 1)

  const mobileDisallowedRange = resolveDefaultMobileReportRange({ days: '365' })
  assert.equal(mobileDisallowedRange.days, DEFAULT_REPORT_PERIOD_DAYS)

  const rangePayload = buildReportRangePayload(7, new Date('2026-03-01T00:00:00.000Z'), new Date('2026-03-07T00:00:00.000Z'))
  assert.deepEqual(rangePayload, {
    days: 7,
    startDate: '2026-03-01T00:00:00.000Z',
    endDate: '2026-03-07T00:00:00.000Z',
  })

  console.log('PASS reporting date-range logic')
}

run()
