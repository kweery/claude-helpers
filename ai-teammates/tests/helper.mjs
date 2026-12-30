// A throwaway project, its own job folder, and the stand-in teammates.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(here, '..', 'scripts', 'teammate.mjs')
export const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-teammates-test-'))
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

let n = 0
export function project({ crlf = false, mate = 'codex' } = {}) {
  const home = path.join(base, `home${++n}`)
  const dir = path.join(base, `repo ${n}`)   // a space, as in many real paths
  fs.mkdirSync(dir)
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  git('init', '-q')
  for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 't'], ['core.autocrlf', String(crlf)]]) git('config', k, v)
  const p = {
    dir, home, git,
    file: f => path.join(dir, f),
    read: f => fs.readFileSync(path.join(dir, f), 'utf8'),
    write: (f, s) => fs.writeFileSync(path.join(dir, f), s),
    run: (args, { env, stdin } = {}) => new Promise(done => {
      const c = execFile(process.execPath, [SCRIPT, ...args], { env: { ...process.env, AI_TEAMMATES_HOME: home, AI_TEAMMATES_CODEX: path.join(here, 'fake-codex.mjs'), AI_TEAMMATES_ANTIGRAVITY: path.join(here, 'fake-agy.mjs'), ...env } },
        (_e, stdout) => done(stdout.startsWith('{') ? JSON.parse(stdout) : stdout))
      c.stdin.end(stdin || '')
    }),
    start: (mode, plan, extra = [], env) => p.run(['start', '--with', mate, '--mode', mode, '--dir', dir, '--brief', '-', ...extra], { stdin: `Do it.\nFAKE ${JSON.stringify(plan)}\n`, env }),
    finish: async (...a) => { const s = await p.start(...a); assert.ok(s.ok, s.error); return p.run(['wait', '--job', s.job, '--max-s', '30']) },
    inJob: (id, name) => fs.readFileSync(path.join(home, 'jobs', id, name), 'utf8'),
    prompt: id => p.inJob(id, 'prompt.md'),
    command: id => JSON.parse(p.inJob(id, 'job.json')).args.join(' '),
  }
  p.write('a.txt', 'a\n'); p.write('b.txt', 'b\n'); p.write('mine.txt', 'mine\n')
  git('add', '-A'); git('commit', '-qm', 'first')
  return p
}
export function alive(pid) {
  try { process.kill(pid, 0) } catch { return false }
  // In a container without an init process, an ended process stays listed as a zombie.
  try { return !/^\d+ \(.*\) Z/s.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')) } catch { return true }
}
