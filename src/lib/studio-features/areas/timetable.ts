import type { StudioFeatureDefinition } from "../types"

/** On by default for every studio (what the schedule did before the switch existed). */
export const SCHEDULE_BOOKED_NAMES_FEATURE = "timetable.showBookedNames" as const

/** On by default for every studio (instructors could always look at the whole studio on the website). */
export const INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE = "timetable.instructorsSeeWholeSchedule" as const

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
    key: INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE,
    area: "timetable",
    type: "boolean",
    default: true,
    label: "Instructors can see the whole studio's schedule",
    description:
      "On the website, instructors can look at every instructor's classes and who is booked into them (they can only manage their own). Off: instructors see only their own classes, and another instructor's class page will not open for them. In the apps instructors always see only their own classes. The studio can also change this on its Settings page.",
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
    key: SCHEDULE_BOOKED_NAMES_FEATURE,
    area: "timetable",
    type: "boolean",
    default: true,
    label: "Show who's booked on the schedule",
    description:
      "Class cards on the studio's and instructors' schedules show who is booked: small initials, with the full list on hover or tap. Off: the cards show how many are booked only; the class page still lists everyone. The studio can also change this on its Settings page.",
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
