// Stands in for the codex CLI.
import fs from 'node:fs'
import { planIn, work } from './fake-work.mjs'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('codex-cli 9.9.9'); process.exit(0) }
if (args[0] === 'login') process.exit(process.env.FAKE_LOGGED_OUT ? 1 : 0)
const plan = planIn(args.at(-1) === '-' ? fs.readFileSync(0, 'utf8') : '')
const say = e => fs.writeSync(1, `${JSON.stringify(e)}\n`)
say({ type: 'thread.started', thread_id: args.includes('resume') ? args[args.indexOf('resume') + 1] : 'session-1' })
await work(plan)
if (plan.fail) { say({ type: 'turn.failed', error: { message: plan.fail } }); process.exit(1) }
fs.writeFileSync(args[args.indexOf('-o') + 1], plan.reply ?? '## Summary\nDone.')
