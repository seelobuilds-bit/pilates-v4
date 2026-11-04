import assert from "node:assert/strict"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import sharp from "sharp"
import {
  MAX_PHOTO_OVERLAY,
  MIN_PHOTO_OVERLAY,
  PHOTO_MUTED_CONTRAST,
  PHOTO_TEXT_CONTRAST,
  PHOTO_TEXT_FLOOR_CONTRAST,
  STORY_BACKGROUND_DEFAULTS,
  isAllowedStoryPhotoFormat,
  isAllowedStoryPhotoUrl,
  parseStoryBackgroundChoice,
  parseStoryBackgroundSettingsInput,
  pickStoryBackground,
  storyBackgroundStoragePrefix,
  storyDesignBackground,
  storyPhotoOverlayAlpha,
  type StoryBackgroundPhoto,
  type StoryBackgroundSettings,
} from "../../src/lib/instagram-stories/backgrounds"
import { buildPhotoStoryColors, buildStoryDesign, contrastRatio, mixColors, type StoryDesign } from "../../src/lib/instagram-stories/design"
import { StoryInputError } from "../../src/lib/instagram-stories/logic"
import { STORY_HEIGHT, STORY_MAX_JPEG_BYTES, STORY_WIDTH, buildStoryElement, renderStoryPicture } from "../../src/lib/instagram-stories/render"

// Story backgrounds: the studio's own photo behind a story. Run with STORY_SAMPLE_DIR=<folder> to
// also save the sample pictures for a person to look at.

const root = process.cwd()
const read = (file: string) => readFileSync(path.join(root, file), "utf8")
let checks = 0
const check = (name: string, fn: () => void) => {
  try {
    fn()
    checks += 1
  } catch (error) {
    console.error(`FAIL: ${name}`)
    throw error
  }
}

const SUPABASE = "https://abcd1234.supabase.co"
const photoUrl = (studioId: string, file: string) => `${SUPABASE}/storage/v1/object/public/uploads/studio/${studioId}/instagram-story-backgrounds/${file}`
const photos: StoryBackgroundPhoto[] = ["p1", "p2", "p3"].map((id) => ({ id, url: photoUrl("studio1", `${id}.jpg`), width: 1440, height: 1920 }))

check("owner choice for one story", () => {
  assert.equal(parseStoryBackgroundChoice(undefined), "DEFAULT")
  assert.equal(parseStoryBackgroundChoice(""), "DEFAULT")
  assert.equal(parseStoryBackgroundChoice("DEFAULT"), "DEFAULT")
  assert.equal(parseStoryBackgroundChoice("PLAIN"), "PLAIN")
  assert.deepEqual(parseStoryBackgroundChoice("cmabc123"), { photoId: "cmabc123" })
  assert.throws(() => parseStoryBackgroundChoice("../../etc"), StoryInputError)
  assert.throws(() => parseStoryBackgroundChoice({ photoId: "x" }), StoryInputError)
})

check("background settings parse", () => {
  assert.deepEqual(parseStoryBackgroundSettingsInput({ mode: "PHOTO", defaultPhotoId: "p2", rotate: true, overlay: "LIGHT" }, ["p1", "p2"]), {
    mode: "PHOTO",
    defaultPhotoId: "p2",
    rotate: true,
    overlay: "LIGHT",
  })
  assert.deepEqual(parseStoryBackgroundSettingsInput({ mode: "PLAIN" }, []), { mode: "PLAIN", defaultPhotoId: null, rotate: false, overlay: "DARK" })
  assert.throws(() => parseStoryBackgroundSettingsInput({ mode: "PHOTO" }, []), /Add a photo first/)
  assert.throws(() => parseStoryBackgroundSettingsInput({ mode: "PHOTO", defaultPhotoId: "other-studio-photo" }, ["p1"]), /no longer/)
  assert.throws(() => parseStoryBackgroundSettingsInput({ mode: "VIDEO" }, ["p1"]), StoryInputError)
  assert.throws(() => parseStoryBackgroundSettingsInput(null, ["p1"]), StoryInputError)
})

check("which background a story gets", () => {
  const photoSettings: StoryBackgroundSettings = { ...STORY_BACKGROUND_DEFAULTS, mode: "PHOTO" }
  const pick = (settings: StoryBackgroundSettings, choice: Parameters<typeof pickStoryBackground>[0]["choice"], cursor = 0, list = photos) =>
    pickStoryBackground({ settings, photos: list, choice, rotationCursor: cursor })
  // Today's look stays the default.
  assert.deepEqual(pick(STORY_BACKGROUND_DEFAULTS, "DEFAULT").background, { kind: "PLAIN" })
  // Photo mode without a chosen photo: the first one.
  assert.deepEqual(pick(photoSettings, "DEFAULT").background, { kind: "PHOTO", photoId: "p1", url: photos[0].url, overlay: "DARK" })
  assert.equal(pick({ ...photoSettings, defaultPhotoId: "p3" }, "DEFAULT").background.kind === "PHOTO" && (pick({ ...photoSettings, defaultPhotoId: "p3" }, "DEFAULT").background as { photoId: string }).photoId, "p3")
  // No photos left: plain, never an error.
  assert.deepEqual(pick(photoSettings, "DEFAULT", 0, []).background, { kind: "PLAIN" })
  // Taking turns: one after another, round and round, and only then does the rotation move on.
  const rotate = { ...photoSettings, rotate: true }
  assert.deepEqual([0, 1, 2, 3, 4].map((cursor) => (pick(rotate, "DEFAULT", cursor).background as { photoId: string }).photoId), ["p1", "p2", "p3", "p1", "p2"])
  assert.equal(pick(rotate, "DEFAULT", 4).tookTurn, true)
  assert.equal(pick(rotate, "DEFAULT", 0, photos.slice(0, 1)).tookTurn, false, "one photo: nothing to rotate")
  assert.equal(pick(photoSettings, "DEFAULT").tookTurn, false)
  // The owner's own pick for one story.
  assert.deepEqual(pick(photoSettings, "PLAIN").background, { kind: "PLAIN" })
  assert.deepEqual(pick(STORY_BACKGROUND_DEFAULTS, { photoId: "p2" }).background, { kind: "PHOTO", photoId: "p2", url: photos[1].url, overlay: "DARK" }, "any photo, even with the plain default")
  assert.deepEqual(pick(rotate, { photoId: "gone" }).background, { kind: "PLAIN" }, "a removed photo falls back to plain")
  assert.equal(pick(rotate, { photoId: "p2" }).tookTurn, false, "a picked photo doesn't move the rotation")
  assert.equal((pick({ ...photoSettings, overlay: "LIGHT" }, "DEFAULT").background as { overlay: string }).overlay, "LIGHT")
})

check("older stories read as plain", () => {
  assert.deepEqual(storyDesignBackground({}), { kind: "PLAIN" })
  assert.deepEqual(storyDesignBackground(null), { kind: "PLAIN" })
  assert.deepEqual(storyDesignBackground({ background: { kind: "PHOTO" } }), { kind: "PLAIN" }, "a broken record is plain")
  assert.deepEqual(storyDesignBackground({ background: { kind: "PHOTO", photoId: "p1", url: "u", overlay: "odd" } }), { kind: "PHOTO", photoId: "p1", url: "u", overlay: "DARK" })
})

check("only our own story photo folder is ever fetched", () => {
  const storage = { supabaseUrl: SUPABASE, bucket: "uploads" }
  assert.equal(storyBackgroundStoragePrefix("studio1"), "studio/studio1/instagram-story-backgrounds/")
  assert.equal(isAllowedStoryPhotoUrl(photoUrl("cmstudio1", "1762250000000-a1b2c3d4e5f6.jpg"), storage), true)
  for (const bad of [
    "https://evil.example.com/storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/a.jpg",
    `${SUPABASE}.evil.com/storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/a.jpg`,
    `http://abcd1234.supabase.co/storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/a.jpg`,
    `${SUPABASE}/storage/v1/object/public/uploads/studio/s1/logos/a.jpg`,
    `${SUPABASE}/storage/v1/object/public/uploads-private/studio/s1/instagram-story-backgrounds/a.jpg`,
    `${SUPABASE}/storage/v1/object/sign/uploads/studio/s1/instagram-story-backgrounds/a.jpg`,
    `${SUPABASE}/storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/../../logos/a.jpg`,
    `${SUPABASE}/storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/sub%2F..%2Fa.jpg`,
    `${SUPABASE}/storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/a.jpg?download=1`,
    `https://user:pw@abcd1234.supabase.co/storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/a.jpg`,
    "file:///etc/passwd",
    "not a url",
  ]) {
    assert.equal(isAllowedStoryPhotoUrl(bad, storage), false, bad)
  }
  assert.equal(isAllowedStoryPhotoUrl(photoUrl("s1", "a.jpg"), { supabaseUrl: undefined, bucket: "uploads" }), false, "no storage set up: nothing is fetched")
  assert.equal(
    isAllowedStoryPhotoUrl(`${SUPABASE}//storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/a.jpg`, { supabaseUrl: `${SUPABASE}/`, bucket: "uploads" }),
    true,
    "a storage address saved with a trailing slash still finds our own photos"
  )
  assert.equal(isAllowedStoryPhotoUrl(`${SUPABASE}//storage/v1/object/public/uploads/studio/s1/logos/a.jpg`, { supabaseUrl: `${SUPABASE}/`, bucket: "uploads" }), false)
  assert.equal(isAllowedStoryPhotoUrl("http://127.0.0.1:54321/storage/v1/object/public/uploads/studio/s1/instagram-story-backgrounds/a.jpg", { supabaseUrl: "http://127.0.0.1:54321", bucket: "uploads" }), true, "local Supabase")
})

check("only real photos are kept, whatever the browser says the file is", () => {
  for (const format of ["jpeg", "png", "webp"]) assert.equal(isAllowedStoryPhotoFormat(format), true, format)
  for (const format of ["svg", "gif", "tiff", "heif", "pdf", "raw", "", undefined, null]) assert.equal(isAllowedStoryPhotoFormat(format), false, String(format))
  const store = read("src/lib/instagram-stories/background-store.ts")
  assert.match(store, /isAllowedStoryPhotoFormat\(meta\.format\)\) throw new StoryInputError/, "the opened file's real format is checked before it is used")
})

check("the wash makes the text read on any photo", () => {
  const brand = { name: "Riverflow", primaryColor: "#7a8f6a" }
  for (const overlay of ["DARK", "LIGHT"] as const) {
    const colors = buildPhotoStoryColors(overlay, brand)
    for (const photo of [["#ffffff"], ["#000000"], ["#f4e9d8", "#2b2b2b", "#ffd27a", "#6c8ebf"], ["#808080"]]) {
      const alpha = storyPhotoOverlayAlpha(photo, colors.background, colors.text)
      assert.ok(alpha >= MIN_PHOTO_OVERLAY && alpha <= MAX_PHOTO_OVERLAY)
      if (alpha < MAX_PHOTO_OVERLAY) {
        const worst = photo.map((sample) => contrastRatio(mixColors(sample, colors.background, alpha), colors.text)).sort((a, b) => a - b)[0]
        assert.ok(worst >= PHOTO_TEXT_CONTRAST - 0.01 || photo.length > 1, `${overlay} wash on ${photo.join(",")}: contrast ${worst}`)
      }
    }
    assert.ok(contrastRatio(colors.text, colors.background) >= 7, `${overlay}: text on the wash itself`)
    assert.ok(contrastRatio(colors.accent, colors.accentText) >= 3, `${overlay}: the spots pill reads`)
  }
  assert.equal(storyPhotoOverlayAlpha(["#000000"], "#101010", "#ffffff"), MIN_PHOTO_OVERLAY, "a dark photo keeps the light wash")
  assert.ok(storyPhotoOverlayAlpha(["#ffffff"], "#101010", "#ffffff") > 0.5, "a white wall gets a strong wash")
  assert.equal(storyPhotoOverlayAlpha([], "#101010", "#ffffff"), MAX_PHOTO_OVERLAY)
  // A dark room with one bright window: most of the photo would allow a light wash, but the text
  // that crosses the window must still read (the large-text minimum).
  for (const overlay of ["DARK", "LIGHT"] as const) {
    const colors = buildPhotoStoryColors(overlay, { name: "Reformed", primaryColor: "#c9a227" })
    const room = overlay === "DARK" ? "#1c1c1c" : "#f2efe9"
    const window = overlay === "DARK" ? "#ffffff" : "#000000"
    const photo = [...Array.from({ length: 99 }, () => room), window]
    const alpha = storyPhotoOverlayAlpha(photo, colors.background, colors.text, colors.muted)
    assert.ok(contrastRatio(mixColors(window, colors.background, alpha), colors.text) >= PHOTO_TEXT_FLOOR_CONTRAST - 0.01, `${overlay}: text over the window`)
    // Mid-tone photos: the softer lines (top line, location) read too, not only the main text.
    for (const mid of ["#808080", "#9a8f7e", "#b5b5b5", "#5c5c5c"]) {
      const midAlpha = storyPhotoOverlayAlpha([mid], colors.background, colors.text, colors.muted)
      if (midAlpha < MAX_PHOTO_OVERLAY) {
        const washed = mixColors(mid, colors.background, midAlpha)
        assert.ok(contrastRatio(washed, colors.text) >= PHOTO_TEXT_CONTRAST - 0.01, `${overlay} on ${mid}: text`)
        assert.ok(contrastRatio(washed, colors.muted) >= PHOTO_MUTED_CONTRAST - 0.01, `${overlay} on ${mid}: softer lines`)
      }
    }
  }
})

check("design records the background", () => {
  const base = {
    style: "BRAND" as const,
    callToAction: "REPLY" as const,
    headline: "Spaces available",
    brand: { name: "Reformed", country: "UK", primaryColor: "#111111" },
    timeZone: "Europe/London",
    appBaseUrl: "https://www.thecurrent.app",
    shortCode: "k7q2mx",
    classInfo: { name: "Reformer Flow", startTime: new Date("2026-11-05T18:00:00Z"), capacity: 12, booked: 3, teacherFirstName: "Sarah", locationName: null, showLocation: false },
  }
  const plain = buildStoryDesign(base)
  assert.deepEqual(plain.background, { kind: "PLAIN" })
  assert.equal(plain.version, 2, "an optional field: older stories still read")
  const background = { kind: "PHOTO" as const, photoId: "p1", url: photos[0].url, overlay: "DARK" as const }
  const onPhoto = buildStoryDesign({ ...base, background })
  assert.deepEqual(onPhoto.background, background)
  assert.equal(onPhoto.colors.text, "#ffffff")
  const tree = JSON.stringify(buildStoryElement(onPhoto, null, { onPhoto: true }))
  assert.equal(tree.includes("borderRadius\":9999,\"backgroundColor\":\"" + onPhoto.colors.decoration), false, "no circles over a photo")
})

check("wiring", () => {
  const sql = read("prisma/sql/add_instagram_story_backgrounds.sql")
  const code = sql.replace(/--.*$/gm, "")
  assert.match(code, /CREATE TABLE IF NOT EXISTS "InstagramStoryBackgroundSettings"/)
  assert.match(code, /CREATE TABLE IF NOT EXISTS "InstagramStoryBackgroundPhoto"/)
  assert.equal((code.match(/ENABLE ROW LEVEL SECURITY/g) || []).length, 2)
  assert.equal((code.match(/REVOKE ALL PRIVILEGES ON TABLE public\."InstagramStoryBackground(Settings|Photo)" FROM anon, authenticated/g) || []).length, 2)
  assert.doesNotMatch(code, /\bDROP\b|\bDELETE\b|\bTRUNCATE\b|\bUPDATE\b|\bALTER TABLE\b(?![^;]*ENABLE ROW LEVEL SECURITY)/i, "additive only")
  const schema = read("prisma/schema.prisma")
  assert.match(schema, /model InstagramStoryBackgroundSettings \{/)
  assert.match(schema, /model InstagramStoryBackgroundPhoto \{/)
  const store = read("src/lib/instagram-stories/background-store.ts")
  assert.match(store, /isMissingStorySchema\(error\)\) return NOT_READY/, "no SQL yet: plain background, nothing breaks")
  assert.match(store, /storyBackgroundStoragePrefix\(params\.studioId\)/, "photos go in the studio's own story photo folder")
  assert.match(store, /usedByStories === 0 && ownFolder/, "only unused files in the story photo folder are deleted")
  const runner = read("src/lib/instagram-stories/runner.ts")
  assert.match(runner, /resolveStoryBackground\(studioId\)[\s\S]*source: "RULE"[\s\S]*background: background\.background/, "rule stories use the studio's usual background")
  assert.match(runner, /resolveStoryBackground\(params\.studioId, params\.background \?\? "DEFAULT"\)/, "owner stories use the picked background")
  assert.match(read("src/app/api/studio/instagram-stories/post/route.ts"), /parseStoryBackgroundChoice/)
  assert.match(read("src/app/api/studio/instagram-stories/preview/route.ts"), /resolveStoryBackground\(studioId, choice\)/)
  const route = read("src/app/api/studio/instagram-stories/backgrounds/route.ts")
  assert.match(route, /role !== "OWNER"/)
  assert.equal((route.match(/crossSite\(request\)/g) || []).length, 3, "every change checks the request comes from the app")
  assert.match(read("src/lib/instagram-stories/render.ts"), /redirect: "error"/)
})

/** A made-up "studio photo": bright window light at the top, a warm floor, soft shapes. No real photo. */
async function samplePhoto() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fdf6e9"/><stop offset="0.55" stop-color="#e9d6bb"/><stop offset="1" stop-color="#9c7a55"/></linearGradient>
<radialGradient id="sun" cx="0.72" cy="0.22" r="0.4"><stop offset="0" stop-color="#ffffff" stop-opacity="0.95"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
<linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b98a5e"/><stop offset="1" stop-color="#6e4a2c"/></linearGradient>
</defs>
<rect width="1600" height="1200" fill="url(#sky)"/>
<rect x="520" y="90" width="260" height="560" fill="#ffffff" opacity="0.9"/>
<rect x="840" y="90" width="260" height="560" fill="#ffffff" opacity="0.9"/>
<rect x="645" y="90" width="10" height="560" fill="#cbb89c"/>
<rect x="965" y="90" width="10" height="560" fill="#cbb89c"/>
<rect x="520" y="360" width="580" height="10" fill="#cbb89c"/>
<rect width="1600" height="1200" fill="url(#sun)"/>
<rect x="0" y="820" width="1600" height="380" fill="url(#floor)"/>
<path d="M0 900 H1600 M0 990 H1600 M0 1090 H1600" stroke="#5a3b22" stroke-width="4" opacity="0.5"/>
<rect x="420" y="760" width="760" height="56" rx="18" fill="#2f2c29"/>
<rect x="460" y="740" width="200" height="40" rx="12" fill="#e8e1d5"/>
<rect x="470" y="816" width="34" height="150" fill="#2f2c29"/>
<rect x="1100" y="816" width="34" height="150" fill="#2f2c29"/>
<circle cx="250" cy="560" r="150" fill="#5f7a4e"/>
<circle cx="330" cy="470" r="110" fill="#7a8f6a"/>
<rect x="200" y="660" width="120" height="160" rx="10" fill="#d9c7ad"/>
</svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer()
}

async function renderCheck() {
  const photo = await samplePhoto()
  const sampleDir = process.env.STORY_SAMPLE_DIR
  if (sampleDir) mkdirSync(sampleDir, { recursive: true })
  const brand = { name: "Riverflow", country: "IE", primaryColor: "#7a8f6a" }
  const designFor = (count: number, overlay: "DARK" | "LIGHT"): StoryDesign =>
    buildStoryDesign({
      style: "BRAND",
      callToAction: count === 1 ? "REPLY" : "LINK",
      headline: count === 1 ? "Spaces available" : "Spaces this week",
      brand,
      timeZone: "Europe/Dublin",
      appBaseUrl: "https://www.thecurrent.app",
      shortCode: "k7q2mx",
      background: { kind: "PHOTO", photoId: "p1", url: photos[0].url, overlay },
      classes: Array.from({ length: count }, (_, index) => ({
        id: `c${index}`,
        name: ["Reformer Flow", "Mat Pilates", "Reformer Sculpt"][index],
        startTime: new Date(Date.UTC(2026, 10, 5 + index, 18, 0)),
        capacity: 12,
        booked: 3 + index,
        teacherFirstName: ["Sarah", "Jo", "Amy"][index],
        locationName: null,
        showLocation: false,
      })),
    })
  for (const [count, overlay] of [[1, "DARK"], [3, "DARK"], [1, "LIGHT"], [3, "LIGHT"]] as const) {
    const design = designFor(count, overlay)
    const result = await renderStoryPicture(design, { offline: true, loadPhoto: async (url) => (url === photos[0].url ? photo : null) })
    assert.equal(result.background, "photo")
    assert.ok(result.overlay !== null && result.overlay >= MIN_PHOTO_OVERLAY)
    const meta = await sharp(result.jpeg).metadata()
    assert.equal(meta.format, "jpeg", "Instagram takes JPEG only")
    assert.equal(meta.width, STORY_WIDTH)
    assert.equal(meta.height, STORY_HEIGHT)
    assert.ok(result.jpeg.byteLength < STORY_MAX_JPEG_BYTES && result.jpeg.byteLength < 8_000_000, "under Instagram's 8 MB")
    if (sampleDir) writeFileSync(path.join(sampleDir, `story-photo-${count}-class-${overlay.toLowerCase()}.jpg`), result.jpeg)
  }
  // The photo can't be loaded: the story still goes up, on the plain background.
  const fallback = await renderStoryPicture(designFor(1, "DARK"), { offline: true, loadPhoto: async () => null })
  assert.equal(fallback.background, "photo_unavailable")
  assert.equal((await sharp(fallback.jpeg).metadata()).width, STORY_WIDTH)
  const broken = await renderStoryPicture(designFor(3, "DARK"), { offline: true, loadPhoto: async () => Buffer.from("not a picture") })
  assert.equal(broken.background, "photo_unavailable", "a file that isn't a picture is drawn plain")
  const thrown = await renderStoryPicture(designFor(1, "DARK"), { offline: true, loadPhoto: async () => Promise.reject(new Error("timeout")) })
  assert.equal(thrown.background, "photo_unavailable")
  if (sampleDir) writeFileSync(path.join(sampleDir, "story-photo-unavailable-fallback.jpg"), fallback.jpeg)
  // Plain stories are unchanged.
  const plainDesign = buildStoryDesign({
    style: "BRAND",
    callToAction: "REPLY",
    headline: "Spaces available",
    brand,
    timeZone: "Europe/Dublin",
    appBaseUrl: "https://www.thecurrent.app",
    shortCode: "k7q2mx",
    classInfo: { name: "Reformer Flow", startTime: new Date("2026-11-05T18:00:00Z"), capacity: 12, booked: 3, teacherFirstName: "Sarah", locationName: null, showLocation: false },
  })
  const plain = await renderStoryPicture(plainDesign, { offline: true, loadPhoto: async () => photo })
  assert.equal(plain.background, "plain", "a plain story never loads a photo")
  if (sampleDir) writeFileSync(path.join(sampleDir, "story-plain-for-comparison.jpg"), plain.jpeg)
  checks += 1
}

renderCheck()
  .then(() => console.log(`PASS: ${checks} story background checks (choices, rotation, safe photo addresses, readable wash, wiring, real 1080x1920 JPEGs on a photo)`))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
