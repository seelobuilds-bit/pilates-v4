import { spawn, spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { createServer as createSocket } from "node:net"
import path from "node:path"

// No dotenv files, real customer records or provider credentials enter this runtime.
const root = process.cwd()
const work = mkdtempSync("/private/tmp/current-class-review-")
const app = path.join(work, "app")
mkdirSync(app)
for (const entry of ["src", "prisma", "scripts", "public", "package.json", "tsconfig.json", "next.config.ts", "postcss.config.mjs", "tailwind.config.js"]) {
  if (existsSync(path.join(root, entry))) cpSync(path.join(root, entry), path.join(app, entry), { recursive: true })
}
symlinkSync(path.join(root, "node_modules"), path.join(app, "node_modules"), "dir")
async function port() {
  const socket = createSocket()
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve))
  const value = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return value
}
const [dbPort, appPort, mailPort] = await Promise.all([port(), port(), port()])
const database = `postgresql://charlie@127.0.0.1:${dbPort}/class_review_qa`
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: work,
  LANG: "en_US.UTF-8",
  LC_ALL: "en_US.UTF-8",
  NODE_ENV: "development",
  DATABASE_URL: database,
  DIRECT_URL: database,
  NEXTAUTH_URL: `http://127.0.0.1:${appPort}`,
  NEXTAUTH_SECRET: "local-class-review-test-secret-only",
  RESEND_API_KEY: "re_local_capture_only",
  RESEND_BASE_URL: `http://127.0.0.1:${mailPort}`,
  NEXT_TELEMETRY_DISABLED: "1",
  REPORT_AUTO_WARMUP: "false",
  TEST_BASE_URL: `http://127.0.0.1:${appPort}`,
  QA_WORK_DIR: work,
  TS_NODE_COMPILER_OPTIONS: JSON.stringify({ module: "CommonJS", moduleResolution: "Node" }),
}
function run(bin, args, cwd = app) {
  const result = spawnSync(bin, args, { cwd, env, encoding: "utf8" })
  if (result.status !== 0) throw new Error(`${bin} failed: ${result.stderr}\n${result.stdout}`)
  return result.stdout
}
const emails = []
const mail = createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/emails") {
    let body = ""
    for await (const chunk of req) body += chunk
    const message = JSON.parse(body)
    if (!message.to.every((address) => address.endsWith("@example.test"))) {
      res.writeHead(400, { "Content-Type": "application/json" })
      return res.end(JSON.stringify({ message: "Only fictional local recipients are allowed" }))
    }
    emails.push(message)
    writeFileSync(path.join(work, "emails.json"), JSON.stringify(emails, null, 2))
    res.writeHead(200, { "Content-Type": "application/json" })
    return res.end(JSON.stringify({ id: `local-email-${emails.length}` }))
  }
  res.writeHead(200, { "Content-Type": "text/html" })
  res.end(`<html><body><h1>Local test inbox</h1>${emails.map((email, index) => `<section><h2>Email ${index + 1}: ${email.subject}</h2>${email.html}</section>`).join("")}</body></html>`)
})
await new Promise((resolve) => mail.listen(mailPort, "127.0.0.1", resolve))
const pgDir = path.join(work, "postgres")
let next
let pgStarted = false
async function cleanup() {
  next?.kill("SIGTERM")
  mail.close()
  if (pgStarted) {
    run("pg_ctl", ["-D", pgDir, "-m", "fast", "-w", "stop"])
    pgStarted = false
  }
}
process.on("SIGTERM", () => { void cleanup().then(() => process.exit(0)) })
process.on("SIGINT", () => { void cleanup().then(() => process.exit(0)) })
try {
  run("initdb", ["-D", pgDir, "--auth=trust", "--no-locale", "-E", "UTF8", "-U", "charlie"])
  run("pg_ctl", ["-D", pgDir, "-l", path.join(work, "postgres.log"), "-o", `-h 127.0.0.1 -p ${dbPort} -k ${work}`, "-w", "start"])
  pgStarted = true
  run("createdb", ["-h", "127.0.0.1", "-p", String(dbPort), "-U", "charlie", "class_review_qa"])
  run(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"])
  run(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "generate"])
  writeFileSync(path.join(work, "env.json"), JSON.stringify(env, null, 2))
  writeFileSync(path.join(work, "emails.json"), "[]")
  console.log(JSON.stringify({ work, pid: process.pid, appUrl: env.NEXTAUTH_URL, inboxUrl: env.RESEND_BASE_URL }))
  next = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(appPort)], { cwd: app, env, stdio: ["ignore", "pipe", "pipe"] })
  const { createWriteStream } = await import("node:fs")
  const log = createWriteStream(path.join(work, "next.log"))
  next.stdout.pipe(log)
  next.stderr.pipe(log)
  for (let attempt = 0; attempt < 90; attempt++) {
    try { if ((await fetch(`${env.NEXTAUTH_URL}/api/auth/csrf`)).ok) break } catch {}
    if (attempt === 89) throw new Error("Local server did not start")
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  const test = spawn(process.execPath, ["-r", "ts-node/register/transpile-only", "-r", "tsconfig-paths/register", "scripts/tests/class-review-local-e2e.ts"], { cwd: app, env, stdio: "inherit" })
  const code = await new Promise((resolve) => test.on("exit", resolve))
  console.log(`E2E exit: ${code}. Evidence: ${work}`)
  if (process.argv.includes("--keep")) {
    console.log("Local runtime remains available for browser checks; stop with Ctrl-C afterwards.")
    await new Promise(() => {})
  }
  await cleanup()
  process.exitCode = Number(code) || 0
} catch (error) {
  console.error(error)
  await cleanup()
  process.exitCode = 1
}
