// Breeze sometimes writes a short working note to itself before a look-up ("Need the current
// booking config so it isn't wiped."). Those notes are not for the owner. Each step's text is held
// back until we know what it is:
//   - the step ends and Breeze is done: it is the answer, so it is shown;
//   - the step ends in a look-up and the text is still a short, one-line note: it is dropped;
//   - the text grows past a short note (long, or more than one line): it is real writing, so it is
//     shown, and the rest of that step streams live as before.
// Pure, so the logic test can check it without the Claude client.

export const WORKING_NOTE_MAX_CHARS = 280

function isPastANote(text: string) {
  return text.length > WORKING_NOTE_MAX_CHARS || text.trim().includes("\n")
}

export function createStepTextGate(emit: (text: string) => void) {
  let held = ""
  let shown = ""
  let flowing = false

  return {
    /** A piece of the step's text as it streams in. */
    push(delta: string) {
      if (!delta) return
      if (flowing) {
        shown += delta
        emit(delta)
        return
      }
      held += delta
      if (isPastANote(held)) {
        flowing = true
        shown += held
        emit(held)
        held = ""
      }
    },
    /**
     * The step is over. `final` is true when Breeze has finished (no look-up follows). Returns the
     * text that reached the owner in this step, to keep as part of the saved answer.
     */
    end(final: boolean) {
      if (held && (final || flowing)) {
        shown += held
        emit(held)
      }
      held = ""
      const kept = shown
      shown = ""
      flowing = false
      return kept
    },
  }
}
