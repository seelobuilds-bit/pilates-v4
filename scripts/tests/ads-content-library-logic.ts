// Regression checks for Ads, first step (29 Nov 2026): the clip library rules, the edit-plan
// checks and the captions reader. No real AI, Mux, storage or database calls.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/* eslint-disable @typescript-eslint/no-require-imports */
const clips = require("../../src/lib/ads/clip-logic") as typeof import("../../src/lib/ads/clip-logic")
const plans = require("../../src/lib/ads/plan-logic") as typeof import("../../src/lib/ads/plan-logic")
const captions = require("../../src/lib/ads/mux-captions") as typeof import("../../src/lib/ads/mux-captions")
const registry = require("../../src/lib/studio-features/registry") as typeof import("../../src/lib/studio-features/registry")
/* eslint-enable @typescript-eslint/no-require-imports */

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

const tags = (fields: Partial<import("../../src/lib/ads/clip-logic").ClipTags> = {}): import("../../src/lib/ads/clip-logic").ClipTags => ({
  summary: "An instructor greets the camera at the studio door.",
  shotType: "talking_head",
  setting: "Studio entrance",
  people: "one",
  hasSpeech: true,
  energy: "steady",
  usable: true,
  qualityNote: "",
  bestFor: ["hook", "hook", "cta"],
  moments: [{ startSeconds: 0, endSeconds: 2.5, what: "She says hello", why: "Warm, direct", hookStrength: "high" }],
  keywords: ["Welcome", "welcome", "door"],
  ...fields,
})

function main() {
  // 1. The switch exists, is off by default and sits in its own area.
  const feature = registry.getStudioFeatureDefinition(clips.ADS_SWITCH)
  assert.ok(feature, "the ads switch is registered")
  assert.equal(feature.type, "boolean")
  assert.equal(feature.default, false, "Ads is off for every studio until CURRENT turns it on")
  assert.equal(feature.area, "ads")
  registry.validateStudioFeatureRegistry()

  // 2. Captions files become timed lines; junk is skipped.
  const vtt = "WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.500\nWelcome to <b>the</b> studio.\n\nNOTE made up\n\n00:02.500 --> 00:05.000 align:start\nYour first class\nis on us.\n\n00:09.000 --> 00:08.000\nbackwards\n"
  const cues = clips.parseVtt(vtt)
  assert.deepEqual(cues, [
    { start: 0, end: 2.5, text: "Welcome to the studio." },
    { start: 2.5, end: 5, text: "Your first class is on us." },
  ])
  assert.equal(clips.cuesToTranscript(cues), "Welcome to the studio. Your first class is on us.")
  assert.equal(clips.cuesToTimedLines(cues), "[0.0-2.5] Welcome to the studio.\n[2.5-5.0] Your first class is on us.\n")
  assert.deepEqual(clips.parseVtt("not a captions file"), [])

  // 3. Stills from the browser: JPEG only, a few, each small, inside the clip.
  const jpeg = `data:image/jpeg;base64,${"A".repeat(40)}`
  const frames = clips.readSampleFrames(
    [
      { atSeconds: 4, dataUrl: jpeg },
      { atSeconds: 1, dataUrl: jpeg },
      { atSeconds: 2, dataUrl: "data:image/png;base64,AAAA" },
      { atSeconds: 2, dataUrl: "data:image/jpeg;base64,<script>" },
      { atSeconds: 99, dataUrl: jpeg },
      { atSeconds: -1, dataUrl: jpeg },
      { atSeconds: 3, dataUrl: `data:image/jpeg;base64,${"A".repeat(clips.MAX_FRAME_BASE64_CHARS + 4)}` },
      "nonsense",
    ],
    10
  )
  assert.deepEqual(frames.map((frame) => frame.atSeconds), [1, 4])
  assert.equal(clips.readSampleFrames(Array.from({ length: 30 }, (_, index) => ({ atSeconds: index, dataUrl: jpeg })), 60).length, clips.MAX_SAMPLE_FRAMES)
  assert.equal(clips.readPoster(jpeg), jpeg)
  assert.equal(clips.readPoster("https://example.com/x.jpg"), null)
  assert.equal(clips.titleFromFileName("IMG_2041 studio-tour.MOV"), "IMG 2041 studio tour")

  // 4. The tagger's reply is tidied: moments stay inside the clip, lists lose repeats.
  const cleaned = clips.cleanClipTags(
    tags({
      moments: [
        { startSeconds: -1, endSeconds: 3, what: "a", why: "b", hookStrength: "high" },
        { startSeconds: 8, endSeconds: 40, what: "c", why: "d", hookStrength: "low" },
        { startSeconds: 11, endSeconds: 12, what: "past the end", why: "", hookStrength: "low" },
        { startSeconds: 5, endSeconds: 5.2, what: "too short", why: "", hookStrength: "low" },
      ],
    }),
    10
  )
  assert.deepEqual(cleaned.moments.map((moment) => [moment.startSeconds, moment.endSeconds]), [[0, 3], [8, 10]])
  assert.deepEqual(cleaned.bestFor, ["hook", "cta"])
  assert.deepEqual(cleaned.keywords, ["welcome", "door"])

  // 5. A clip waits for its words, and only one request tags it at a time.
  const now = new Date("2026-11-29T12:00:00Z")
  assert.equal(clips.clipCanBeTagged({ status: "WAITING", transcriptStatus: "PENDING", tagClaimedAt: null }, now), false)
  assert.equal(clips.clipCanBeTagged({ status: "WAITING", transcriptStatus: "READY", tagClaimedAt: null }, now), true)
  assert.equal(clips.clipCanBeTagged({ status: "WAITING", transcriptStatus: "NONE", tagClaimedAt: null }, now), true)
  assert.equal(clips.clipCanBeTagged({ status: "TAGGING", transcriptStatus: "NONE", tagClaimedAt: new Date(now.getTime() - 30_000) }, now), false)
  assert.equal(clips.clipCanBeTagged({ status: "TAGGING", transcriptStatus: "NONE", tagClaimedAt: new Date(now.getTime() - clips.TAG_CLAIM_STALE_MS - 1) }, now), true)
  assert.equal(clips.clipCanBeTagged({ status: "FAILED", transcriptStatus: "UNAVAILABLE", tagClaimedAt: null }, now), true)
  assert.equal(clips.clipCanBeTagged({ status: "READY", transcriptStatus: "READY", tagClaimedAt: null }, now), false)
  assert.equal(clips.clipStatusLabel({ status: "WAITING", transcriptStatus: "PENDING", statusReason: null }), "Reading the words")

  // 6. The index the planner reads uses short names and maps them back to real clips.
  const index = clips.buildClipIndex([
    { id: "clip_real_1", title: "Hello at the door", durationSeconds: 10, tags: cleaned, cues },
    { id: "clip_real_2", title: "Class from the back", durationSeconds: 30, tags: tags({ shotType: "class_in_action", hasSpeech: false, moments: [] }), cues: [] },
  ])
  assert.equal(index.aliases.get("c1")?.id, "clip_real_1")
  assert.equal(index.aliases.get("c2")?.id, "clip_real_2")
  assert.match(index.text, /## c1: Hello at the door/)
  assert.match(index.text, /\[0\.0-2\.5\] Welcome to the studio\./)
  assert.ok(!index.text.includes("clip_real_1"), "real ids stay out of the prompt")

  // 7. The brief: a goal is needed, the length is one of the three on offer.
  assert.throws(() => plans.readPlanBrief({ goal: "hi" }), plans.PlanBriefError)
  assert.deepEqual(plans.readPlanBrief({ goal: "  Fill the   intro offer ", lengthSeconds: 999 }), { goal: "Fill the intro offer", offer: "", audience: "", lengthSeconds: 25 })
  assert.equal(plans.readPlanBrief({ goal: "Fill the intro offer", lengthSeconds: 40 }).lengthSeconds, 40)

  // 8. Plan checks: good plans are kept with real clip ids; bad ones are dropped with a reason.
  const aliases = new Map([
    ["c1", { id: "clip_real_1", durationSeconds: 10 }],
    ["c2", { id: "clip_real_2", durationSeconds: 30 }],
  ])
  const segment = (clip: string, startSeconds: number, endSeconds: number, role: "hook" | "build" | "cta" = "build") => ({ clip, startSeconds, endSeconds, role, caption: "Your first class is on us", note: "" })
  const draft = (fields: Record<string, unknown>) => ({
    storyline: "first-class-nerves" as const,
    variant: "A" as const,
    title: "Nervous? Start here",
    angle: "Speaks to first-timers.",
    segments: [segment("c1", 0, 2.5, "hook"), segment("C2 ", 4, 12), segment("c1", 6, 14, "cta")],
    endCard: { headline: "Try your first class", subline: "Book in a minute", button: "Book now" },
    adText: { primaryText: "New to Reformer? Start with us.", headline: "Your first class", callToAction: "BOOK_NOW" as const },
    ...fields,
  })
  const checked = plans.checkPlans(
    {
      note: "",
      plans: [
        draft({}),
        draft({ variant: "B", segments: [segment("c9", 0, 2, "hook"), segment("c2", 0, 8)] }),
        draft({ storyline: "the-offer", segments: [segment("c2", 0, 8), segment("c1", 0, 3, "cta")] }),
        draft({ storyline: "studio-tour", segments: [segment("c1", 0, 2, "hook")] }),
        draft({ storyline: "inside-a-class", segments: [segment("c1", 0, 1, "hook"), segment("c2", 0, 1)] }),
        draft({ storyline: "member-story", segments: [segment("c1", 12, 14, "hook"), segment("c2", 0, 8)] }),
        draft({}),
      ],
    },
    aliases,
    25
  )
  assert.equal(checked.plans.length, 1)
  const kept = checked.plans[0]
  assert.equal(kept.version, plans.EDIT_PLAN_VERSION)
  assert.deepEqual(kept.segments.map((entry) => [entry.clipId, entry.startSeconds, entry.endSeconds]), [
    ["clip_real_1", 0, 2.5],
    ["clip_real_2", 4, 12],
    // The last cut ran past the end of a 10-second clip, so it stops at 10.
    ["clip_real_1", 6, 10],
  ])
  assert.equal(plans.planLengthSeconds(kept), 14.5)
  assert.deepEqual(kept.format, { aspect: "9:16", targetSeconds: 25 })
  assert.equal(checked.dropped.length, 6)
  assert.match(checked.dropped[0].reason, /isn't in the library/)
  assert.match(checked.dropped[1].reason, /opening hook/)
  assert.match(checked.dropped[2].reason, /fewer than two/)
  assert.match(checked.dropped[3].reason, /seconds, outside/)
  assert.match(checked.dropped[4].reason, /ran past the end/)
  assert.match(checked.dropped[5].reason, /second copy/)
  assert.deepEqual(plans.readStoredPlan(JSON.parse(JSON.stringify(kept))), kept)
  assert.equal(plans.readStoredPlan({ version: 99, segments: [] }), null)
  assert.equal(plans.readPlanDecision("APPROVED"), "APPROVED")
  assert.equal(plans.readPlanDecision("PUBLISH"), null)

  // 9. Captions from Mux: wait while it works, read them when ready, give up cleanly otherwise.
  assert.deepEqual(captions.readCaptionState({ status: "preparing" }), { state: "preparing" })
  assert.deepEqual(captions.readCaptionState({ status: "errored" }), { state: "none", reason: "The clip could not be processed" })
  assert.deepEqual(captions.readCaptionState({ status: "ready", tracks: [{ type: "video" }] }), { state: "none", reason: "No speech was found" })
  const track = (status: string) => ({ id: "track_1", type: "text", text_source: "generated_vod", status })
  assert.deepEqual(captions.readCaptionState({ status: "ready", tracks: [track("preparing")], playback_ids: [{ id: "pb", policy: "signed" }] }), { state: "preparing" })
  assert.deepEqual(captions.readCaptionState({ status: "ready", tracks: [track("errored")] }), { state: "none", reason: "The words could not be read" })
  assert.deepEqual(captions.readCaptionState({ status: "ready", tracks: [track("ready")], playback_ids: [{ id: "pb", policy: "signed" }] }), { state: "ready", playbackId: "pb", trackId: "track_1" })
  assert.deepEqual(captions.readCaptionState({ status: "ready", tracks: [track("ready")], playback_ids: [{ id: "pb", policy: "public" }] }), { state: "none", reason: "Mux made no private link" })

  // 10. Safety lines in the source: owner only, switch checked, own studio's folder only,
  // approval publishes nothing, and no Meta call anywhere in this first step.
  const access = readSource("src/lib/ads/access.ts")
  assert.match(access, /session\.user\.role !== "OWNER"/)
  assert.match(access, /isAdsOn\(studioId\)/)
  const clipService = readSource("src/lib/ads/clips.ts")
  assert.match(clipService, /path\.startsWith\(`studio\/\$\{owner\.studioId\}\/\$\{ADS_CLIP_FOLDER\}\/`\)/)
  assert.match(clipService, /where: \{ \.\.\.where, status: clip\.status, tagClaimedAt: clip\.tagClaimedAt \}/, "a clip is claimed before it is tagged")
  for (const route of ["route.ts", "clips/route.ts", "clips/[clipId]/route.ts", "clips/[clipId]/process/route.ts", "clips/[clipId]/play/route.ts", "plans/route.ts", "plans/[planId]/route.ts"]) {
    assert.match(readSource(`src/app/api/studio/ads/${route}`), /requireAdsOwner\(\)/, `${route} checks the owner and the switch`)
  }
  for (const file of ["access.ts", "claude.ts", "clips.ts", "plans.ts", "mux-captions.ts", "clip-logic.ts", "plan-logic.ts"]) {
    assert.ok(!/graph\.facebook\.com|facebook\.com\/v\d/.test(readSource(`src/lib/ads/${file}`)), `${file} makes no Meta call`)
  }
  assert.match(readSource("src/lib/ads/claude.ts"), /claude-opus-5-5/)

  console.log("ads content library logic: ok")
}

main()
