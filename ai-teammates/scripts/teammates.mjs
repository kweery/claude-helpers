// The teammates: how each one's own CLI is started, kept inside its sandbox, and read. Everything else about a job is
// the same for all of them and lives in teammate.mjs.
//
//   label, install, login     for messages and the doctor
//   program()                 the command that starts its CLI
//   models                    how to ask it for its models, and how to read the answer: [{ model, efforts }]
//   begin(job, prompt, file)  its arguments, and the file it gets as input (`file` gives a path in the job's folder)
//   env                       what is set for it on top of the user's own environment
//   read(file)                what came out: { session, reply, error, refused, cutOff }; the runner marks each new run
//                             in events.jsonl with { "run": n }
//   pickUp(job, seen, file)   the same as begin, to go on after a run that was cut off
//   limits                    what it is told about its sandbox
//   ownsReview                its CLI can review a change without being told how
//   staysInFolder             a session goes on in the folder it began in, wherever it is resumed from
import fs from 'node:fs'
import path from 'node:path'

export class Problem extends Error {}
export const WIN = process.platform === 'win32'
export const slash = p => (WIN ? String(p).replace(/\\/g, '/') : String(p))
export const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 400)

// CLIs are started directly, never through a shell.
function find(override, names, missing) {
  const viaNode = file => (/\.[cm]?js$/.test(file) ? [process.execPath, file] : [file])
  if (process.env[override]) return viaNode(process.env[override])
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const hit = names.map(n => path.join(dir, n)).find(f => fs.statSync(f, { throwIfNoEntry: false })?.isFile())
    if (hit) return viaNode(hit)
  }
  throw new Problem(missing)
}
function* events(file) {
  let raw = ''
  try { raw = fs.readFileSync(file('events.jsonl'), 'utf8') } catch { /* not started yet */ }
  for (const line of raw.split('\n')) {
    let e
    try { e = JSON.parse(line) } catch { continue }
    if (e && typeof e === 'object') yield e
  }
}

const codex = {
  label: 'Codex',
  login: { args: ['login', 'status'], fix: 'the user has to run: codex login' },
  // On Windows the npm `codex.cmd` shim is replaced by the script it calls.
  program: () => find('AI_TEAMMATES_CODEX', WIN ? ['codex.exe', 'node_modules/@openai/codex/bin/codex.js'] : ['codex'],
    'the codex CLI is not on PATH. Install it with `npm install -g @openai/codex`, then run `codex login`'),
  ownsReview: true,
  models: {
    args: ['debug', 'models'],
    read: out => JSON.parse(out).models.filter(m => m.visibility === 'list').map(m => ({ model: m.slug, efforts: m.supported_reasoning_levels.map(l => l.effort) })),
  },
  limits: {
    write: 'Your sandbox has no network and may refuse to let one program start another (EPERM, "permission denied").',
    read: '',
  },
  begin(job, prompt, file) {
    const out = ['--json', '-o', file('reply.md')]
    if (job.model) out.push('-m', job.model)
    if (job.effort) out.push('-c', `model_reasoning_effort="${job.effort}"`)
    // Explicit, because a user's own settings can let an approval reviewer lift a command out of the sandbox.
    out.push('-c', 'approval_policy="never"')
    if (job.mode === 'write') out.push('-c', 'sandbox_workspace_write.network_access=false', '-c', 'sandbox_workspace_write.writable_roots=[]')
    const sandbox = job.mode === 'write' ? 'workspace-write' : 'read-only'
    // The CLI's own review accepts a target or instructions, not both.
    if (!prompt) return { args: ['exec', 'review', ...job.target, ...out, '-c', `sandbox_mode="${sandbox}"`], input: null }
    if (job.session) return { args: ['exec', '-s', sandbox, 'resume', job.session, ...out, '-c', `sandbox_mode="${sandbox}"`, '--skip-git-repo-check', '-'], input: 'prompt.md' }
    return { args: ['exec', '-s', sandbox, ...out, '--skip-git-repo-check', '-'], input: 'prompt.md' }
  },
  read(file) {
    const seen = { session: null, reply: '', error: null, refused: [], cutOff: false }
    for (const e of events(file)) {
      if (e.type === 'thread.started') seen.session = e.thread_id
      else if (e.type === 'turn.failed') seen.error = oneLine(e.error?.message || 'the turn failed')
      else if (e.type === 'error') seen.error = oneLine(e.message)
    }
    try { seen.reply = fs.readFileSync(file('reply.md'), 'utf8') } catch { /* it gave none */ }
    return seen
  },
}

const antigravity = {
  label: 'Antigravity',
  login: { args: ['login', '--status'], fix: 'the user has to run: agy login' },
  program: () => find('AI_TEAMMATES_ANTIGRAVITY', WIN ? ['agy.exe'] : ['agy'],
    'the Antigravity CLI (agy) is not on PATH. See https://antigravity.google/docs/install, then run `agy login`'),
  staysInFolder: true,
  models: {
    args: ['models'],
    // One line for each model and effort: `name-high<tab>Name (High)`. It takes the bare name together with --effort, but
    // refuses a name that ends in one effort next to another.
    read(out) {
      const levels = ['low', 'medium', 'high', 'xhigh', 'max'], found = new Map()
      for (const [, name] of out.matchAll(/^(\S+)\t/gm)) {
        const [, model, effort] = /^(.+?)(?:-(low|medium|high|xhigh|max))?$/.exec(name)
        found.set(model, [...(found.get(model) || []), ...(effort ? [effort] : [])])
      }
      return [...found].map(([model, efforts]) => ({ model, efforts: levels.filter(l => efforts.includes(l)) }))
    },
  },
  env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },   // an update it starts would be cut off when the job ends
  limits: {
    write: 'Your sandbox has no network. Nobody can approve anything while you work: do not ask to run a command outside the sandbox, and use your file tools only inside this folder.',
    read: '- Nobody can approve anything while you work: do not ask to run a command outside the sandbox, and stay inside this folder.\n- Give your whole answer in your last message, not in a separate document.\n',
  },
  begin(job, prompt, file) {
    // Sandboxed commands run, everything that would need an approval is refused. (Allowing all commands by a rule would
    // also allow them outside the sandbox.) Where there is no sandbox, this refuses every command.
    const settings = { agentMode: 'accept-edits', toolPermission: 'proceed-in-sandbox', enableTerminalSandbox: true, allowNonWorkspaceAccess: false }
    // A command the user once chose to always allow runs outside the sandbox, here too. These two never may.
    const deny = ['command(regex:git(\\.exe)?( .*)? (push|commit)( .*)?)']
    // Holds for its file tools and, through the sandbox, for the commands it runs.
    if (job.mode !== 'write') for (const dir of new Set([job.dir, slash(fs.realpathSync.native(job.dir))])) deny.push(`write_file(${dir})`)
    settings.permissions = { deny }
    fs.writeFileSync(file('settings.json'), JSON.stringify(settings, null, 2))
    return this.turn(job, prompt, file, job.session)
  },
  turn(job, text, file, session) {
    fs.writeFileSync(file('input.jsonl'), `${JSON.stringify({ event: 'user', message: { content: text } })}\n`)
    const args = ['--no-server', '--sandbox', '--mode', 'accept-edits', '--disable-slash-commands', '--settings', file('settings.json'), '--input-format', 'stream-json', '--output-format', 'stream-json']
    if (job.model) args.push('--model', job.model)
    if (job.effort) args.push('--effort', job.effort)
    if (session) args.push('--conversation', session)
    return { args, input: 'input.jsonl' }
  },
  read(file) {
    const seen = { session: null, reply: '', error: null, refused: [], cutOff: false }
    let said = new Map(), lastTool = -1
    for (const e of events(file)) {
      if ('run' in e) {   // the last run is the one that counts
        Object.assign(seen, { reply: '', error: null, cutOff: false })
        said = new Map(); lastTool = -1
      } else if (e.event === 'init') {
        seen.session = e.conversation_id || seen.session
      } else if (e.event === 'step_update') {
        const s = e.step_update || {}
        if (s.conversation_id && seen.session && s.conversation_id !== seen.session) continue   // a subagent's
        if (s.step_type === 'tool' && s.tool_name !== 'finish') lastTool = Math.max(lastTool, s.step_index)
        else if (s.step_type === 'agent_response' && s.text_delta) said.set(s.step_index, (said.get(s.step_index) || '') + s.text_delta)
      } else if (e.event === 'result') {
        const r = e.result || {}
        const refused = (r.denied_actions || []).map(d => d.action)
        seen.session ||= r.conversation_id || null
        seen.refused = [...new Set([...seen.refused, ...refused])]
        if (r.status !== 'SUCCESS') { seen.error = oneLine(r.error || `the run ended as ${r.status}`); continue }
        // `response` runs together everything it said along the way. The report is the last thing it said, if that came
        // after its last action. An action that needs an approval ends the run on the spot, as a success without one.
        seen.reply = [...said].filter(([step, text]) => step > lastTool && text.trim()).at(-1)?.[1] || ''
        seen.cutOff = !seen.reply && refused.length > 0
      }
    }
    return seen
  },
  pickUp(job, seen, file) {
    return this.turn(job, `Your last action needed an approval. Nobody can give one here, so it was refused and your turn ended. Do not try it again and do not look for a way around it. Finish without it, then give your whole final report.${job.mode === 'write' ? ' If a check is left that you cannot run, start the report with `HELP:` as agreed and list the exact commands.' : ''}`, file, seen.session)
  },
}

export const TEAMMATES = { codex, antigravity }
