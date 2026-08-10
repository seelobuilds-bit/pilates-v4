import { execFileSync } from "node:child_process"
import { readFileSync, realpathSync, statSync } from "node:fs"
import { isAbsolute, relative, sep } from "node:path"
import { parseEnv } from "node:util"
import { inspectProviderStagingPreflight } from "../src/lib/payments/provider-staging-preflight"

const MAX_ENVIRONMENT_FILE_BYTES = 1024 * 1024

function isInsideDirectory(parent: string, child: string) {
  const difference = relative(parent, child)
  return difference === "" || (!difference.startsWith(`..${sep}`) && !isAbsolute(difference))
}

export function readStagingPreflightEnvironmentFile(
  requestedPath: string,
  repositoryDirectory: string
): Readonly<Record<string, string | undefined>> {
  if (!requestedPath || !isAbsolute(requestedPath)) {
    throw new Error("The environment file must use an absolute path outside the repository.")
  }

  const realRepositoryDirectory = realpathSync(repositoryDirectory)
  const realEnvironmentFile = realpathSync(requestedPath)
  if (isInsideDirectory(realRepositoryDirectory, realEnvironmentFile)) {
    throw new Error("The environment file must be stored outside the repository.")
  }

  const file = statSync(realEnvironmentFile)
  if (!file.isFile() || file.size <= 0 || file.size > MAX_ENVIRONMENT_FILE_BYTES) {
    throw new Error("The environment file must be a non-empty regular file smaller than 1 MiB.")
  }
  if ((file.mode & 0o077) !== 0) {
    throw new Error("The environment file permissions must be owner-only (chmod 600).")
  }

  return parseEnv(readFileSync(realEnvironmentFile, "utf8"))
}

export function parseStagingPreflightArguments(args: readonly string[]) {
  const normalizedArgs = args[0] === "--" ? args.slice(1) : args
  if (normalizedArgs.length === 0) return null
  if (normalizedArgs.length !== 1 || !normalizedArgs[0].startsWith("--env-file=")) {
    throw new Error("Use either no argument or exactly --env-file=/absolute/path.")
  }
  return normalizedArgs[0].slice("--env-file=".length)
}

export function runProviderPaymentStagingPreflight() {
  let branch = ""
  try {
    branch = execFileSync("git", ["branch", "--show-current"], {
      encoding: "utf8",
    }).trim()
  } catch {
    branch = "unavailable"
  }

  let environment: Readonly<Record<string, string | undefined>> = process.env
  try {
    const environmentFile = parseStagingPreflightArguments(process.argv.slice(2))
    if (environmentFile) {
      environment = readStagingPreflightEnvironmentFile(environmentFile, process.cwd())
    }
  } catch {
    console.error(
      "Unable to load the staging environment safely. Use one owner-only file outside the repository and do not paste secrets into the command."
    )
    process.exitCode = 1
    return
  }

  const result = inspectProviderStagingPreflight(environment, branch)
  for (const item of result.checks) {
    console.log(`${item.passed ? "PASS" : "FAIL"} ${item.id}: ${item.message}`)
  }

  if (!result.passed) {
    console.error("Staging payment configuration is not safe to test yet. No secret values were printed.")
    process.exitCode = 1
  } else {
    console.log("Staging payment configuration passed the pre-database safety check. No database or provider was contacted.")
  }
}

if (require.main === module) {
  runProviderPaymentStagingPreflight()
}
