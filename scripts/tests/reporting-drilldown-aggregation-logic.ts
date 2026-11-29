import assert from "node:assert/strict"
import {
  aggregateReportMetricDrilldownSeries,
  formatReportMetricDrilldownLabel,
} from "../../src/lib/reporting/drilldown-aggregation"

const revenuePoints = [
  { date: "2026-03-01", value: 10 },
  { date: "2026-03-02", value: 20 },
  { date: "2026-03-08", value: 30 },
  { date: "2026-04-01", value: 40.125 },
  { date: "2027-01-03", value: 50 },
]

assert.deepEqual(
  aggregateReportMetricDrilldownSeries(revenuePoints, "day"),
  [
    { date: "2026-03-01", label: "1 Mar", value: 10 },
    { date: "2026-03-02", label: "2 Mar", value: 20 },
    { date: "2026-03-08", label: "8 Mar", value: 30 },
    { date: "2026-04-01", label: "1 Apr", value: 40.13 },
    { date: "2027-01-03", label: "3 Jan", value: 50 },
  ],
  "day granularity should keep one bucket per date and round summed currency-style values"
)

assert.deepEqual(
  aggregateReportMetricDrilldownSeries(revenuePoints, "week"),
  [
    { date: "2026-02-23", label: "23 Feb", value: 10 },
    { date: "2026-03-02", label: "2 Mar", value: 50 },
    { date: "2026-03-30", label: "30 Mar", value: 40.13 },
    { date: "2026-12-28", label: "28 Dec", value: 50 },
  ],
  "week granularity should use Monday starts and keep Sunday in the previous week"
)

assert.deepEqual(
  aggregateReportMetricDrilldownSeries(revenuePoints, "month"),
  [
    { date: "2026-03-01", label: "Mar 2026", value: 60 },
    { date: "2026-04-01", label: "Apr 2026", value: 40.13 },
    { date: "2027-01-01", label: "Jan 2027", value: 50 },
  ],
  "month granularity should sum all points in each calendar month"
)

assert.deepEqual(
  aggregateReportMetricDrilldownSeries(revenuePoints, "year"),
  [
    { date: "2026-01-01", label: "2026", value: 100.13 },
    { date: "2027-01-01", label: "2027", value: 50 },
  ],
  "year granularity should sum all points in each calendar year"
)

assert.deepEqual(
  aggregateReportMetricDrilldownSeries(
    [
      { date: "2026-03-01", value: 80 },
      { date: "2026-03-02", value: 60 },
      { date: "2026-03-08", value: 100 },
    ],
    "week",
    "average"
  ),
  [
    { date: "2026-02-23", label: "23 Feb", value: 80 },
    { date: "2026-03-02", label: "2 Mar", value: 80 },
  ],
  "average mode should average percentage-style metrics such as fill rate"
)

assert.deepEqual(
  aggregateReportMetricDrilldownSeries(
    [
      { date: "not-a-date", value: 100 },
      { date: "2026-03-02", value: 25 },
    ],
    "day"
  ),
  [{ date: "2026-03-02", label: "2 Mar", value: 25 }],
  "invalid dates should be ignored instead of creating broken chart buckets"
)

assert.equal(formatReportMetricDrilldownLabel(new Date("2026-01-01T00:00:00.000Z"), "year"), "2026")

console.log("Reporting drilldown aggregation logic passed")
