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
  {
    key: "timetable.instructorBookingChanges",
    area: "timetable",
    type: "boolean",
    default: true,
    label: "Instructors can cancel and move clients",
    description:
      "Instructors can take a client out of one of their own classes, or move them to another of their classes, on the website and in the apps. The class credit goes back, or moves with them, exactly as when the studio does it. Card-paid places are left for the studio. Off: instructors can still check clients in and mark no-shows.",
    planned: false,
  },
  {
    key: "timetable.eventsAndPopupsTab",
    area: "timetable",
    type: "boolean",
    default: false,
    label: "Events & pop-ups on the Classes page",
    description:
      "The Classes page lists classes and events & pop-ups separately, with search and one tidy row each, and every event date's booking link is ready to copy. Off: the Classes page shows one card per class, as before.",
    planned: false,
  },
] as const satisfies readonly StudioFeatureDefinition[]
