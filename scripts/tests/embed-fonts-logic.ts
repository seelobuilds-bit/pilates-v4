import assert from "node:assert/strict"
import {
  EMBED_FONT_OPTIONS,
  isEmbedFontKey,
  resolveEmbedFontFamily,
  resolveEmbedFontGoogleHref,
  resolveEmbedFontKey,
} from "../../src/lib/embed-fonts"

const leagueSpartan = EMBED_FONT_OPTIONS.find((fontOption) => fontOption.key === "league-spartan")
const sanchez = EMBED_FONT_OPTIONS.find((fontOption) => fontOption.key === "sanchez")

assert.ok(leagueSpartan, "League Spartan should be available in studio font options")
assert.ok(sanchez, "Sanchez should be available in studio font options")

assert.equal(isEmbedFontKey("league-spartan"), true, "League Spartan should pass font key validation")
assert.equal(isEmbedFontKey("sanchez"), true, "Sanchez should pass font key validation")
assert.equal(resolveEmbedFontKey("league-spartan"), "league-spartan", "League Spartan should resolve by key")
assert.equal(resolveEmbedFontKey("sanchez"), "sanchez", "Sanchez should resolve by key")

assert.match(resolveEmbedFontFamily("league-spartan"), /League Spartan/, "League Spartan should resolve its font stack")
assert.match(resolveEmbedFontFamily("sanchez"), /Sanchez/, "Sanchez should resolve its font stack")
assert.match(
  resolveEmbedFontGoogleHref("league-spartan") ?? "",
  /family=League\+Spartan/,
  "League Spartan should resolve its Google Fonts href"
)
assert.match(
  resolveEmbedFontGoogleHref("sanchez") ?? "",
  /family=Sanchez/,
  "Sanchez should resolve its Google Fonts href"
)

console.log("Embed fonts logic passed")
