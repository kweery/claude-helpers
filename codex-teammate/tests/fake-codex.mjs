// Stands in for the codex CLI. What it does comes from a line `FAKE {json}` in the prompt, or from $FAKE_CODEX.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('codex-cli 9.9.9'); process.exit(0) }
if (args[0] === 'login') { console.log(process.env.FAKE_LOGGED_OUT ? 'Not logged in' : 'Logged in'); process.exit(process.env.FAKE_LOGGED_OUT ? 1 : 0) }
const prompt = args.at(-1) === '-' ? fs.readFileSync(0, 'utf8') : ''
const plan = JSON.parse(/^FAKE (.*)$/m.exec(prompt)?.[1] || process.env.FAKE_CODEX || '{}')
const say = e => fs.writeSync(1, `${JSON.stringify(e)}\n`)
say({ type: 'thread.started', thread_id: args.includes('resume') ? args[args.indexOf('resume') + 1] : 'session-1' })
for (const file of plan.delete || []) fs.rmSync(file)
for (const dir of plan.mkdir || []) fs.mkdirSync(dir)
for (const [file, target] of Object.entries(plan.link || {})) fs.symlinkSync(target, file)
for (const [file, content] of Object.entries(plan.write || {})) fs.writeFileSync(file, content)
if (plan.git) execFileSync('git', plan.git)
if (plan.child) {   // a program Codex started, which must not outlive a stopped job
  const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
  fs.writeFileSync(plan.child, String(c.pid))
}
if (plan.sleep) await new Promise(r => setTimeout(r, plan.sleep))
if (plan.fail) { say({ type: 'turn.failed', error: { message: plan.fail } }); process.exit(1) }
fs.writeFileSync(args[args.indexOf('-o') + 1], plan.reply ?? '## Summary\nDone.')
