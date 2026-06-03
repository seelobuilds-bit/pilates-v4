import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const importer = readFileSync(path.join(process.cwd(), "scripts", "import-reformed-live-studio.ts"), "utf8")

assert.ok(!importer.includes("Imported historical Reformed class."), "Reformed class descriptions should not expose migration copy")
assert.match(importer, /description: publicDefinition\?\.description \|\| ""/)

console.log("Reformed class description copy logic passed")
