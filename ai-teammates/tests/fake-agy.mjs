// Stands in for the Antigravity CLI. Events and endings are as the real one (1.6) gives them.
import fs from 'node:fs'
import path from 'node:path'
import { planIn, work } from './fake-work.mjs'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('9.9.9'); process.exit(0) }
if (args[0] === 'login') process.exit(process.env.FAKE_LOGGED_OUT ? 1 : 0)
if (args[0] === 'models') {
  console.log('Fetching available models...\nswift-2-high\tSwift (High)\nswift-2-xhigh\tSwift (XHigh)\nswift-2-low\tSwift (Low)\nconductor\tConductor')
  process.exit(0)
}
const after = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const content = JSON.parse(fs.readFileSync(0, 'utf8')).message.content
// Every run of one job, for the tests to look at. The plan stays that of the first.
const log = path.join(path.dirname(after('--settings')), 'fake-runs.json')
const runs = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : []
runs.push({ content, conversation: after('--conversation'), updates: process.env.AGY_CLI_DISABLE_AUTO_UPDATE === 'true' ? 'off' : 'on' })
fs.writeFileSync(log, JSON.stringify(runs))
const plan = planIn(runs[0].content)
if (plan.crashAt === runs.length) { if (plan.crash) console.error(plan.crash); process.exit(7) }
if (plan.settle) fs.writeFileSync(path.join(path.dirname(log), 'end.json'), JSON.stringify({ exit: null, stopped: 'stopped', error: null, late: true }))   // as a stop does that finds the runner frozen
if (plan.breakInput) {   // the job's folder can no longer be written as the runner expects
  const input = path.join(path.dirname(log), 'input.jsonl')
  if (process.platform === 'win32') fs.chmodSync(input, 0o444)
  else { fs.rmSync(input); fs.mkdirSync(input) }
}

const id = after('--conversation') || 'conversation-1'
const say = e => fs.writeSync(1, `${JSON.stringify(e)}\n`)
let step = 0
const update = (step_type, more) => say({ event: 'step_update', step_update: { conversation_id: id, step_index: step++, state: 'DONE', step_type, ...more } })
const text = t => { for (const [i, part] of [t.slice(0, 3), t.slice(3)].entries()) { update('agent_response', { state: i ? 'DONE' : 'ACTIVE', text_delta: part }); step-- } step++ }
const end = result => { say({ event: 'result', result: { conversation_id: id, status: 'SUCCESS', response: '', ...result } }); process.exit(result.status ? 1 : 0) }

say({ event: 'init', conversation_id: id, init: { permission_mode: 'proceed-in-sandbox' } })
if (runs.length === 1) await work(plan)
if (plan.fail) end({ status: 'ERROR', error: plan.fail })
text('I will look at the files first.')
update('tool', { tool_name: 'run_command' })
if (runs.length <= (plan.refuse || 0)) console.error('agy: no output produced')
if (runs.length <= (plan.refuse || 0)) end({ response: 'I will look at the files first.', denied_actions: [{ action: 'command', display_name: 'Bash' }] })
if (plan.waiting) { text('Still waiting for the tests.'); update('system_message', {}) }
const reply = plan.reply ?? '## Summary\nDone.'
if (reply) text(reply)
say({ event: 'step_update', step_update: { conversation_id: 'a-subagent', step_index: 99, state: 'DONE', step_type: 'agent_response', text_delta: 'from a subagent' } })
end({ response: `I will look at the files first.${reply}` })
