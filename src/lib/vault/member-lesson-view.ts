// What a Vault video looks like to anyone who is not the studio's own staff (members and
// anonymous visitors on the course page).
//
// The video-copy bookkeeping (where the original file is stored, the copy's ids) is for the server
// only. Before November 2026 it was sent to everyone, including for locked paid videos, which gave
// away the stored file's address. A locked video also carries none of its content.

const SERVER_ONLY_LESSON_FIELDS = ["muxAssetId", "muxPlaybackId", "muxStatus", "muxSourceUrl", "muxCheckedAt"] as const

type ServerOnlyLessonField = (typeof SERVER_ONLY_LESSON_FIELDS)[number]

export function toMemberVaultLesson<T extends Record<string, unknown>>(
  lesson: T,
  options: { locked: boolean }
): Omit<T, ServerOnlyLessonField> {
  const view: Record<string, unknown> = { ...lesson }
  for (const field of SERVER_ONLY_LESSON_FIELDS) delete view[field]
  if (options.locked) {
    view.videoUrl = null
    view.pdfUrl = null
    view.textContent = null
    if ("quizContent" in view) view.quizContent = null
    view.resources = []
  }
  return view as Omit<T, ServerOnlyLessonField>
}
