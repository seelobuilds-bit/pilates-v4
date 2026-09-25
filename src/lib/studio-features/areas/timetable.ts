import type { StudioFeatureDefinition } from "../types"

export const timetableFeatures = [
  {
    key: "timetable.instructorOwnClassesFirst",
    area: "timetable",
    type: "boolean",
    default: true,
    label: "Instructors see their own classes first",
    description: "Instructors open the timetable on their own classes and can switch to the whole studio. Their choice is remembered.",
    refs: ["RRF-021"],
    planned: false,
  },
  {
    key: "timetable.endWarningWeeks",
    area: "timetable",
    type: "number",
    default: 4,
    min: 0,
    max: 26,
    unit: "weeks",
    label: "Warn before the timetable runs out",
    description: "Show a warning on the schedule when a repeating class, or the whole timetable, ends within this many weeks. 0 turns the warning off.",
    refs: ["RRF-023"],
    planned: false,
  },
] as const satisfies readonly StudioFeatureDefinition[]
