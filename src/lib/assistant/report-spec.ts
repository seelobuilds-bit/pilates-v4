import { z } from "zod"

// What Breeze hands over when it makes a report on any topic: words, headline figures, charts
// and tables. The server checks it against this shape, saves it for the owner's studio and draws
// it as a PDF in the studio's own look. Pure: safe to test.

const short = (max: number) => z.string().trim().min(1).max(max)

export const ReportChartSchema = z.object({
  kind: z.enum(["bar", "line"]),
  /** Shown after each value: "%", " classes". Money goes in `prefix` ("€"). */
  suffix: z.string().max(12).optional(),
  prefix: z.string().max(4).optional(),
  caption: z.string().trim().max(200).optional(),
  points: z.array(z.object({ label: short(48), value: z.number().finite() })).min(1).max(60),
})

export const ReportTableSchema = z.object({
  columns: z.array(short(28)).min(2).max(8),
  rows: z.array(z.array(z.string().max(80)).min(1).max(8)).min(1).max(250),
  note: z.string().trim().max(200).optional(),
})

export const ReportSectionSchema = z.object({
  heading: short(80),
  text: z.string().trim().max(1200).optional(),
  insights: z.array(short(280)).max(8).optional(),
  chart: ReportChartSchema.optional(),
  table: ReportTableSchema.optional(),
})

export const ReportSpecSchema = z.object({
  title: short(90),
  /** The period and scope in plain words: "Last 73 days, 19 Sept to 30 Nov 2026, all locations". */
  period: short(120),
  summary: short(1200),
  highlights: z.array(z.object({ label: short(30), value: short(20), note: z.string().trim().max(44).optional() })).max(8).optional(),
  sections: z.array(ReportSectionSchema).min(1).max(14),
})

export type ReportSpec = z.infer<typeof ReportSpecSchema>
export type ReportSection = z.infer<typeof ReportSectionSchema>

/** The same shape as plain JSON Schema, for the tool definition. */
export const REPORT_SPEC_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "The report's title, up to 90 characters." },
    period: { type: "string", description: "The days and scope it covers, in plain words: 'Last 73 days, 19 Sept to 30 Nov 2026, all locations'." },
    summary: { type: "string", description: "Two to four sentences: the story of this report for a busy owner." },
    highlights: {
      type: "array",
      description: "Up to 8 headline figures shown as tiles at the top.",
      items: {
        type: "object",
        properties: { label: { type: "string" }, value: { type: "string", description: "Already formatted: '71%', '€170,720', '46'." }, note: { type: "string" } },
        required: ["label", "value"],
      },
    },
    sections: {
      type: "array",
      description: "1 to 14 sections. Each has a heading and any of: text, insights (short bullet points), one chart, one table.",
      items: {
        type: "object",
        properties: {
          heading: { type: "string" },
          text: { type: "string" },
          insights: { type: "array", items: { type: "string" }, description: "Up to 8 short, plain observations or suggestions." },
          chart: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["bar", "line"], description: "bar: compare things (classes, instructors). line: a trend over time, points in date order." },
              prefix: { type: "string", description: "Before each value, such as a currency sign." },
              suffix: { type: "string", description: "After each value, such as '%'." },
              caption: { type: "string" },
              points: { type: "array", items: { type: "object", properties: { label: { type: "string" }, value: { type: "number" } }, required: ["label", "value"] }, description: "Up to 60 points. For a bar chart keep it to about 25 and put the rest in a table." },
            },
            required: ["kind", "points"],
          },
          table: {
            type: "object",
            properties: {
              columns: { type: "array", items: { type: "string" }, description: "2 to 8 column titles." },
              rows: { type: "array", items: { type: "array", items: { type: "string" } }, description: "Every row, values already formatted as text. Up to 250 rows: include everyone, don't cut the list." },
              note: { type: "string" },
            },
            required: ["columns", "rows"],
          },
        },
        required: ["heading"],
      },
    },
  },
  required: ["title", "period", "summary", "sections"],
} as const

/** Plain words on what was wrong, for the model to fix and try again. */
export function describeReportSpecProblems(error: z.ZodError) {
  return error.issues.slice(0, 8).map((issue) => `${issue.path.join(".") || "report"}: ${issue.message}`).join("; ")
}
