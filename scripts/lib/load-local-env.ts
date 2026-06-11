import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

function parseEnvLine(line: string) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith("#")) return null

  const equalsIndex = trimmed.indexOf("=")
  if (equalsIndex <= 0) return null

  const key = trimmed.slice(0, equalsIndex).trim()
  let value = trimmed.slice(equalsIndex + 1).trim()

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1)
  }

  return key ? { key, value } : null
}

export function loadLocalEnv(cwd = process.cwd()) {
  for (const filename of [".env.local", ".env"]) {
    const filePath = path.join(cwd, filename)
    if (!existsSync(filePath)) continue

    const contents = readFileSync(filePath, "utf8")
    for (const line of contents.split(/\r?\n/)) {
      const parsed = parseEnvLine(line)
      if (!parsed || process.env[parsed.key] !== undefined) continue
      process.env[parsed.key] = parsed.value
    }
  }
}
