#!/usr/bin/env node
// Runs another AI's CLI (Codex or Antigravity) as a background teammate. Needs Node 20+, git and that CLI, logged in;
// nothing else. What differs between the teammates is in teammates.mjs.
//
// Everything it keeps is in ~/.ai-teammates, outside your projects:
//   jobs/<id>/     one job: the prompt, the CLI's events and reply, how it ended
//   trees/<key>/   one project: snapshots of its working tree, and who may write in it
//
// A small detached "runner" process owns each job. It starts the CLI, enforces the time limit, and records the end, so a
// job survives the tool call that started it. Stopping a job is leaving a file for its runner to find.
//
// A write job is bracketed by two snapshots of the working tree. They live in a git store of their own that holds the
// files byte for byte: the project's index, history and objects are never touched, and its settings (line endings,
// filters, flags on files, clean-up of objects) cannot change what is recorded. That is how the script can say exactly
// what a teammate changed, and take only that back, in a tree that already held someone's uncommitted work.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { oneLine, Problem, slash, TEAMMATES, WIN } from './teammates.mjs'

const SELF = fileURLToPath(import.meta.url)
const HOME = process.env.AI_TEAMMATES_HOME || path.join(os.homedir(), '.ai-teammates')
const JOBS = path.join(HOME, 'jobs')
const TREES = path.join(HOME, 'trees')
const QUIET_MS = 20e3   // a job that showed no sign of life for this long has lost its runner
const KEEP_DAYS = 14
const RECORD_MIN = 10   // a snapshot that takes longer than this is stuck
const REPLY_MAX = 20000
const PICK_UPS = 3      // how often a run that was cut off is taken up again

const USAGE = `usage: node teammate.mjs <command> [options]     every command prints one JSON object

  doctor [--with <teammate>]      who is installed and logged in?
  models --with <teammate>        which models and effort levels it offers
  start --with codex|antigravity  start a job in the background; prints its id
        --mode write|read|review  change files, answer a question, or review a change
        [--dir <folder>]          the project (default: current folder)
        [--brief <file> | -]      what you ask: a file, or - for stdin (optional for a review)
        [--continue <job>]        go on in that job's session, which remembers everything so far (same teammate)
        [--base <ref> | --commit <sha> | --uncommitted]    what to review (default: --uncommitted)
        [--model <m>] [--effort <e>]    default: the user's own settings for that CLI
        [--limit-min <n>]         stop the job after n minutes (default: 60 for write, 30 otherwise)
  wait  --job <id> [--max-s <n>]  wait for the end (default: up to 3600 s), then print the result
  stop  --job <id>                stop it now; for a lost job, make sure nothing is left running and record its changes
  undo  --job <id> [--force]      take back what a write job changed, and nothing else
  jobs  [--dir <folder>]          recent jobs, newest first
`

// ---- files of a job ----

const inJob = (id, name) => path.join(JOBS, id, name)
function save(id, name, data) {
  const file = inJob(id, name)
  fs.writeFileSync(`${file}.part`, JSON.stringify(data, null, 2))
  // On Windows a rename can fail for a moment while another process is reading the target.
  for (let left = 40; ; left--) {
    try { return fs.renameSync(`${file}.part`, file) } catch (e) {
      if (!left || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
  }
}
function load(id, name) {
  try { return JSON.parse(fs.readFileSync(inJob(id, name), 'utf8')) } catch { return null }
}
function text(id, name) {
  try { return fs.readFileSync(inJob(id, name), 'utf8') } catch { return '' }
}
function requireJob(id) {
  if (!id) throw new Problem('--job <id> is required')
  const job = /^[a-z]+-[a-z0-9]+$/.test(id) ? load(id, 'job.json') : null
  if (!job) throw new Problem(`no such job: ${id}`)
  return job
}
function teammate(name) {
  if (!Object.hasOwn(TEAMMATES, name ?? '')) throw new Problem(`--with must be ${Object.keys(TEAMMATES).join(' or ')}`)
  return TEAMMATES[name]
}
const mateOf = job => TEAMMATES[job.with]
const list = dir => { try { return fs.readdirSync(dir) } catch { return [] } }
const jobIds = () => list(JOBS)

// Shows that a job (or an undo) is alive, for as long as the returned timer runs.
function keepAlive(id) {
  const beat = () => fs.writeFileSync(inJob(id, 'beat'), '')
  beat()
  return setInterval(beat, 1000)
}
function isLive(id) {
  const beat = fs.statSync(inJob(id, 'beat'), { throwIfNoEntry: false })?.mtimeMs ?? 0
  return Date.now() - beat < QUIET_MS && !load(id, 'end.json')
}
// Right after the computer slept, every job looks quiet until its next sign of life.
async function mayBeLive(id) {
  if (isLive(id)) return true
  if (load(id, 'end.json') || !fs.existsSync(path.join(JOBS, id))) return false
  await sleep(2500)
  return isLive(id)
}

// ---- git ----

// Paths pass through as latin1 strings, one character per byte, so a name that is not valid UTF-8 stays itself.
const show = p => Buffer.from(p, 'latin1').toString('utf8')
const onDisk = (root, p) => fs.lstatSync(Buffer.concat([Buffer.from(`${root}/`), Buffer.from(p, 'latin1')]), { throwIfNoEntry: false })
const CLEAN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX)$/i.test(k)))

// Not spawnSync: a snapshot of a large project takes a while, and the job has to keep showing it is alive.
const gits = new Set()
function git(dir, args, { env, input = '', check = true } = {}) {
  return new Promise((done, fail) => {
    const child = spawn('git', ['-C', dir, ...args], { env: { ...CLEAN_ENV, GIT_OPTIONAL_LOCKS: '0', ...env }, windowsHide: true })
    gits.add(child)
    const out = [], err = []
    child.stdout.on('data', d => out.push(d))
    child.stderr.on('data', d => err.push(d))
    child.stdin.on('error', () => {})   // git may finish without reading its input
    child.stdin.end(Buffer.from(input, 'latin1'))
    child.on('error', e => fail(new Problem(`git does not run: ${e.message}`)))
    child.on('close', code => {
      gits.delete(child)
      if (code === 0) done(Buffer.concat(out).toString('latin1'))
      else if (!check) done(null)
      else fail(new Problem(`git ${args.find(a => /^[a-z]+(-[a-z]+)*$/.test(a))} failed: ${oneLine(Buffer.concat(err).toString('utf8'))}`))
    })
  })
}
const fields = out => out.split('\0').filter(Boolean)
async function topLevel(dir) {
  const out = await git(dir, ['rev-parse', '--show-toplevel'], { check: false })
  return out === null ? null : show(out.replace(/\n$/, ''))
}
const headOf = async root => (await git(root, ['rev-parse', '--verify', '-q', 'HEAD'], { check: false }))?.trim() || null

// Files with uncommitted content, for the note to the teammate.
async function uncommitted(root) {
  const parts = (await git(root, ['status', '--porcelain=v1', '-z', '-uall'])).split('\0')
  const out = []
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].length < 4) continue
    out.push(show(parts[i].slice(3)))
    if (/[RC]/.test(parts[i].slice(0, 2))) i++   // the next field is the old name
  }
  return [...new Set(out)]
}

// ---- snapshots of a working tree ----

const treeDir = root => path.join(TREES, createHash('sha1').update(WIN ? root.toLowerCase() : root).digest('hex').slice(0, 16))
const storeOf = root => path.join(treeDir(root), 'store')
const inStore = (root, args, options) => git(root, ['--git-dir', storeOf(root), '--work-tree', root, ...args], options)

async function openStore(root) {
  const store = storeOf(root)
  const info = name => path.join(store, 'info', name)
  if (!fs.existsSync(path.join(store, 'ready'))) {
    fs.rmSync(store, { recursive: true, force: true })
    fs.mkdirSync(store, { recursive: true })
    await git(root, ['init', '-q', '--bare', store])
    fs.mkdirSync(path.join(store, 'info'), { recursive: true })
    // Wins over every .gitattributes in the project: bytes go in and come out as they are.
    fs.writeFileSync(info('attributes'), '* -text -ident -filter !eol !working-tree-encoding\n')
    fs.writeFileSync(path.join(store, 'ready'), root)
  }
  // Its own settings, plus what the project knows about its disk and about files to ignore. Links are always links here,
  // also where the project's own git writes them as text files.
  const settings = [['repositoryformatversion', '0'], ['bare', 'false'], ['autocrlf', 'false'], ['safecrlf', 'false'], ['longpaths', 'true'],
    ['whitespace', 'cr-at-eol'], ['compression', '1'], ['symlinks', 'true'], ['fsync', 'none'], ['fsyncObjectFiles', 'false'], ...['fsmonitor', 'untrackedCache', 'splitIndex', 'sparseCheckout'].map(k => [k, 'false'])]
  const own = await git(root, ['config', '-z', '--get-regexp', '^core\\.(filemode|ignorecase|excludesfile)$'], { check: false })
  for (const entry of fields(own || '')) {
    const at = entry.indexOf('\n')   // a key alone means true
    settings.push(at < 0 ? [entry.slice(5), 'true'] : [entry.slice(5, at), entry.slice(at + 1)])
  }
  const quoted = v => `"${v.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n')}"`
  fs.writeFileSync(path.join(store, 'config'), `[core]\n${settings.map(([k, v]) => `\t${k} = ${quoted(v)}\n`).join('')}[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n`, 'latin1')
  const exclude = show((await git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'])).replace(/\n$/, ''))
  fs.writeFileSync(info('exclude'), fs.existsSync(exclude) ? fs.readFileSync(exclude) : '')
  fs.rmSync(path.join(store, 'index.lock'), { force: true })   // left by a snapshot that was cut off; the caller holds the tree
}
// The tree as it is now: every file git does not ignore, and every file the project tracks even though ignored.
// `fresh`, before a job: leave out files that an earlier job recorded and that are ignored by now. During a job they
// stay, so that a new ignore rule does not look like a deletion.
async function snapshot(root, { fresh = false } = {}) {
  await openStore(root)
  const ignored = ['ls-files', '-z', '--cached', '--ignored', '--exclude-standard']
  const tracked = fields(await git(root, ignored)).filter(p => onDisk(root, p))
  // The first time, as one pack: thousands of small new files are slow to write where a virus scanner looks at each.
  const first = !fs.existsSync(path.join(storeOf(root), 'index'))
  if (fresh && !first) {
    const keep = new Set(tracked)
    const drop = fields(await inStore(root, ignored)).filter(p => !keep.has(p))
    if (drop.length) await inStore(root, ['update-index', '-z', '--index-info'], { input: drop.map(p => `0 ${'0'.repeat(40)}\t${p}\0`).join('') })
  }
  await inStore(root, [...(first ? ['-c', 'core.bigFileThreshold=1'] : []), 'add', '-A'])
  if (tracked.length) await inStore(root, ['--literal-pathspecs', 'add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: tracked.join('\0') })
  return (await inStore(root, ['write-tree'])).trim()
}
// What is there but not in the snapshot just taken; a folder ends in `/`.
const leftOut = async root => fields(await inStore(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']))

async function changesBetween(root, before, after) {
  const parts = (await inStore(root, ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', before, after])).split('\0')
  const out = []
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [mode, , blob, , change] = parts[i].slice(1).split(' ')
    out.push({ change, path: parts[i + 1], mode, blob })
  }
  return out
}
// `changed` is the teammate's. A file that only came into view because an ignore rule changed was there before the job, or may
// have been: nobody recorded it, so it is `unclear`, and undo leaves it alone.
async function changesOf(job, end) {
  const hidden = new Set(job.ignored)
  const wasHidden = p => hidden.has(p) || [...p.matchAll(/\//g)].some(m => hidden.has(p.slice(0, m.index + 1)))
  const all = await changesBetween(job.root, job.before, end.after)
  const unclear = all.filter(c => c.change === 'A' && wasHidden(c.path))
  return { changed: all.filter(c => !unclear.includes(c)), unclear }
}

// ---- one writer per tree ----

// Claims are numbered files, each naming its job. The highest counts, for as long as its job is alive. None is ever
// taken over in place, so two that start at the same moment cannot both win. Returns who had the tree before.
async function claim(root, id) {
  const dir = path.join(treeDir(root), 'writers')
  fs.mkdirSync(dir, { recursive: true })
  const numbers = () => list(dir).map(Number).sort((a, b) => a - b)
  const last = numbers().at(-1) ?? 0
  const busy = who => new Problem(`a teammate is already writing in this tree${who ? ` (job ${who})` : ''}. Wait for it or stop it, or use a separate git worktree`)
  let owner = ''
  if (last) {
    const file = path.join(dir, String(last))
    owner = fs.readFileSync(file, 'utf8')
    if (owner ? await mayBeLive(owner) || leftoverOf(owner) : Date.now() - fs.statSync(file).mtimeMs < QUIET_MS) throw busy(owner)
  }
  const mine = path.join(dir, String(last + 1))
  try { fs.writeFileSync(mine, id, { flag: 'wx' }) } catch (e) { throw e.code === 'EEXIST' ? busy() : e }
  if (numbers().at(-1) !== last + 1) { fs.rmSync(mine, { force: true }); throw busy() }
  for (const n of numbers()) if (n <= last) fs.rmSync(path.join(dir, String(n)), { force: true })
  return owner
}
// Asked again before anything is written, in case the computer slept long enough for someone else to take the tree.
function holds(root, id) {
  const dir = path.join(treeDir(root), 'writers')
  const last = Math.max(0, ...list(dir).map(Number))
  return last > 0 && fs.readFileSync(path.join(dir, String(last)), 'utf8') === id
}

// Runs `work` with the tree to itself, for commands that write in it but are not jobs.
async function withTree(root, kind, work) {
  const id = `${kind}-${Date.now().toString(36)}${process.pid.toString(36)}`
  fs.mkdirSync(path.join(JOBS, id), { recursive: true })
  const alive = keepAlive(id)
  try {
    return await work(await claim(root, id), () => { if (!holds(root, id)) throw new Problem('another job took this tree in the meantime; nothing was done') })
  } finally {
    clearInterval(alive)
    fs.rmSync(path.join(JOBS, id), { recursive: true, force: true })
  }
}

// ---- processes ----

function killTree(pid) {
  if (WIN) spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else for (const target of [-pid, pid]) { try { process.kill(target, 'SIGKILL') } catch { /* gone */ } }
}
const exists = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
// The CLI's process of a job whose runner is gone. A process id gets reused, so it is this job's only if its command
// line names the job; when that cannot be read, `certain` is false: enough to keep others out, not to kill it. (One
// that ended but was never cleaned up, as in some containers, has no command line of its own and does not count.)
function leftoverOf(id) {
  const pid = load(id, 'processes.json')?.cli
  if (!pid || load(id, 'end.json') || isLive(id) || !exists(pid)) return null
  const r = WIN
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: 30e3 })
    : spawnSync('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 30e3 })
  const line = (r.stdout || '').trim()
  return line && !line.includes(id) ? null : exists(pid) ? { pid, certain: !!line } : null
}

// ---- what a teammate is told, around the brief ----

const WRITE_RULES = (dirty, limits) => `You and Claude work on this project as teammates. Claude gave you the job below. When you finish, Claude reads your diff and runs what you could not.

How we work:
- Edit files in this working tree. Leave git itself alone: no add, commit, stash, checkout, reset or branch.
- ${dirty.length ? `These files already held uncommitted work that is not yours. Change one only if the job needs it, and keep what is there:\n${dirty.slice(0, 60).map(f => `    ${f}`).join('\n')}${dirty.length > 60 ? `\n    ... and ${dirty.length - 60} more` : ''}` : 'The working tree was clean when you started, so every change in it will be read as yours.'}
- Do the job and nothing beside it. If you notice something else worth fixing, mention it at the end.
- Run the project's own tests and build as far as you can, and read the output. ${limits} When it stops you, do not work around it by changing tests, scripts or settings: hand that check to Claude.${WIN ? ' PowerShell may refuse `npm` and `npx`; `npm.cmd` and `npx.cmd` are the same programs.' : ''}
- Stop every program you start, such as a dev server, before you finish.
- Nobody can answer you while you work. Settle small things yourself and say how you settled them.

Your last message decides what happens next. Its FIRST line is one of these:
- \`HELP: <what you need>\` when the code is written but a check could not run here. List the exact commands for Claude to run. You get the results in this same session.
- \`QUESTION: <the question>\` when a choice is really Claude's or the user's to make. List the options and the one you would pick.
- \`BLOCKED: <why>\` when you cannot do the job.
- anything else when the job is done and checked.
After that line give: ## Summary (what changed and why), ## Checks (every command and whether it passed, failed or did not run), ## Worth knowing (assumptions, risks, things you left alone).

The job:

`
const READ_RULES = limits => `You and Claude work on this project as teammates. Claude wants your own view on the question below. You can read everything here and change nothing.

- Look at the code yourself before you answer. Claude's description may be incomplete or wrong.
- Start with your answer, then the reasons, with file:line for whatever you rely on.
- Say plainly where you disagree, what you are unsure of, and what would settle it.
${limits}
The question:

`
const REVIEW_RULES = (how, limits) => `You and Claude work on this project as teammates. Review the change described below. You can read everything here and change nothing.

- See the change with: ${how}. Read the code around it too, not just the diff.
- Report defects this change introduces that its author would want to fix. Skip style and matters of taste.
- One item each: \`- [P0|P1|P2|P3] <title> - <file>:<line>\`, then the input or situation that goes wrong and what happens. P0 is the worst.
- If you find nothing, say so and say what you checked.
${limits}
What to look at in particular:

`
const CONTINUE_WRITE = `This continues our job. The same rules hold: leave git alone, stay inside the job, and start your last message with HELP:, QUESTION: or BLOCKED: if one of them applies, otherwise with your summary.

`

function reviewTarget(o) {
  if ([o.base, o.commit, o.uncommitted].filter(Boolean).length > 1) throw new Problem('give only one of --base, --commit, --uncommitted')
  if (o.base) return { flags: ['--base', o.base], how: `\`git diff ${o.base}...HEAD\`` }
  if (o.commit) return { flags: ['--commit', o.commit], how: `\`git show ${o.commit}\`` }
  return { flags: ['--uncommitted'], how: '`git status --short` and `git diff HEAD`; read untracked files directly' }
}

// ---- commands ----

function readBrief(from) {
  if (!from) return ''
  const raw = from === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(from), 'utf8')
  const brief = raw.replace(/^\uFEFF/, '').trim()
  if (!brief) throw new Problem('the brief is empty')
  return brief
}

const selfCommand = (...args) => `node "${slash(SELF)}" ${args.join(' ')}`

async function start(o) {
  const previous = o.continue ? requireJob(o.continue) : null
  if (previous && o.with && o.with !== previous.with) throw new Problem(`job ${previous.id} was ${mateOf(previous).label}'s. Another teammate does not know its session: leave out --continue and brief it from the start`)
  const who = previous?.with || o.with
  const mate = teammate(who)
  if (previous && (isLive(previous.id) || leftoverOf(previous.id))) throw new Problem(`job ${previous.id} is still running`)
  const session = previous ? seenIn(previous).session : null
  if (previous && !session) throw new Problem(`job ${previous.id} has no session to continue`)
  const mode = o.mode || (previous?.mode === 'write' ? 'write' : previous ? 'read' : null)
  if (!['write', 'read', 'review'].includes(mode)) throw new Problem('--mode must be write, read or review')
  if (previous && mode === 'review') throw new Problem('a review starts fresh: leave out --continue, or use --mode read to talk about it')
  const limitMin = Number(o['limit-min'] ?? (mode === 'write' ? 60 : 30))
  if (!(limitMin > 0)) throw new Problem('--limit-min must be a number above 0')
  for (const [name, value] of [['--model', o.model], ['--effort', o.effort], ['--base', o.base], ['--commit', o.commit]]) {
    if (value !== undefined && !/^[\w][\w./:@^~-]*$/.test(value)) throw new Problem(`${name}: unexpected value ${value}`)
  }

  const dir = path.resolve(o.dir || previous?.dir || '.')
  if (!fs.existsSync(dir)) throw new Problem(`no such folder: ${dir}`)
  const root = await topLevel(dir)
  if (!root && mode !== 'read') throw new Problem(`${slash(dir)} is not in a git repository. A ${mode} job needs one`)
  const brief = readBrief(o.brief)
  if (!brief && mode !== 'review') throw new Problem('--brief <file> is required (or - to read it from stdin)')
  if (previous && mate.staysInFolder && !samePath(root || dir, previous.dir)) throw new Problem(`${mate.label} keeps a session in the folder it began in, ${previous.dir}. For another folder, leave out --continue`)
  const program = mate.program()

  const id = `${mode}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`
  fs.mkdirSync(path.join(JOBS, id), { recursive: true })
  const alive = keepAlive(id)
  try {
    if (mode === 'write') await claim(root, id)
    const job = {
      id, with: who, mode, dir: slash(root || dir), root, session, continues: previous?.id || null, limitMin, startedAt: Date.now(),
      model: o.model || previous?.model || null, effort: o.effort || (o.model ? null : previous?.effort) || null,
    }
    let prompt = null
    if (mode === 'write') {
      job.head = await headOf(root)
      job.before = await snapshot(root, { fresh: true })
      job.ignored = await leftOut(root)
      prompt = (previous?.mode === 'write' ? CONTINUE_WRITE : WRITE_RULES(await uncommitted(root), mate.limits.write)) + brief
    } else if (mode === 'review') {
      const target = reviewTarget(o)
      if (brief || !mate.ownsReview) prompt = REVIEW_RULES(target.how, mate.limits.read) + (brief || 'The whole change.')
      else job.target = target.flags
    } else {
      prompt = previous ? brief : READ_RULES(mate.limits.read) + brief
    }
    if (prompt) fs.writeFileSync(inJob(id, 'prompt.md'), prompt)
    job.program = program
    Object.assign(job, mate.begin(job, prompt, name => inJob(id, name)))
    if (mode === 'write' && !holds(root, id)) throw new Problem('another job took this tree in the meantime; nothing was started')
    save(id, 'job.json', job)
  } catch (e) {
    fs.rmSync(path.join(JOBS, id), { recursive: true, force: true })
    throw e
  } finally {
    clearInterval(alive)
  }
  spawn(process.execPath, [SELF, 'run-job', '--job', id], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  forgetOldJobs()
  return { ok: true, job: id, with: who, mode, dir: slash(root || dir), next: selfCommand('wait', '--job', id) }
}

// Best effort: what cannot be removed now is tried again at the next start.
function forgetOldJobs() {
  const remove = dir => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* in use */ } }
  const old = ms => Date.now() - ms > KEEP_DAYS * 86400e3
  const age = file => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
  const inUse = new Set()
  for (const id of jobIds()) {
    if (old(age(inJob(id, 'beat')))) remove(path.join(JOBS, id))
    else { const root = load(id, 'job.json')?.root; if (root) inUse.add(treeDir(root)) }
  }
  for (const name of list(TREES)) {
    const dir = path.join(TREES, name)
    if (!inUse.has(dir) && old(age(path.join(dir, 'writers')))) remove(dir)
  }
}
const samePath = (a, b) => (WIN ? slash(a).toLowerCase() === slash(b).toLowerCase() : a === b)

// Internal: the detached process that owns one job.
async function runJob({ job: id }) {
  const job = requireJob(id)
  const mate = mateOf(job)
  const file = name => inJob(id, name)
  const alive = keepAlive(id)
  const end = { exit: null, stopped: null, error: null }
  const deadline = job.startedAt + job.limitMin * 60e3
  // Not any more when this process was frozen for a while, and a stop or another job took it for gone.
  const ours = () => !load(id, 'end.json') && (job.mode !== 'write' || holds(job.root, id))
  let child = null, ended = null
  // Keeps trying until the CLI is really gone.
  const watch = () => {
    end.stopped ??= fs.existsSync(file('stop')) ? 'stopped' : Date.now() > deadline ? 'timed-out' : null
    if ((end.stopped || end.error) && child?.pid) killTree(child.pid)
  }
  const watching = setInterval(watch, 500)
  const run = async ({ args, input }, n) => {
    fs.appendFileSync(file('events.jsonl'), `${JSON.stringify({ run: n })}\n`)
    const stdio = [input ? fs.openSync(file(input), 'r') : 'ignore', fs.openSync(file('events.jsonl'), 'a'), fs.openSync(file('stderr.log'), 'w')]
    child = spawn(job.program[0], [...job.program.slice(1), ...args], { cwd: job.root || job.dir, env: { ...process.env, ...mate.env }, detached: !WIN, windowsHide: true, stdio })
    ended = new Promise(done => {
      child.on('error', e => { end.error = `${mate.label} did not start: ${oneLine(e.message)}`; done() })
      child.on('exit', code => { end.exit = code; done() })
    })
    for (const fd of stdio) if (fd !== 'ignore') fs.closeSync(fd)
    save(id, 'processes.json', { runner: process.pid, cli: child.pid ?? null })
    await ended
    // What it left running would go on changing files. (Windows forgets who started a process once its parent is gone.)
    if (!WIN && child.pid) killTree(child.pid)
    child = null
  }
  try {
    let step = job
    for (let n = 0; ; n++) {
      watch()
      if (end.stopped || !ours()) break
      await run(step, n)
      const seen = mate.read(file)
      if (seen.reply && !fs.existsSync(file('reply.md'))) fs.writeFileSync(file('reply.md'), seen.reply)
      if (!seen.cutOff || end.exit !== 0 || n === PICK_UPS) break
      step = mate.pickUp(job, seen, file)
    }
  } catch (e) {   // the CLI may be running still, and what it changed has to be recorded
    end.error ??= oneLine(e.message)
    if (child?.pid) { killTree(child.pid); await ended }
  }
  clearInterval(watching)
  if (!load(id, 'end.json')) {
    if (job.mode === 'write' && ours()) await record(job, end)
    else if (job.mode === 'write') end.unrecorded = 'the changes could not be recorded: another job has written in this tree since'
    save(id, 'end.json', { ...end, endedAt: Date.now() })
  }
  clearInterval(alive)
}
async function record(job, end) {
  const giveUp = setTimeout(() => { for (const g of gits) g.kill('SIGKILL') }, RECORD_MIN * 60e3)
  try {
    end.after = await snapshot(job.root)
    end.head = await headOf(job.root)
  } catch (e) {
    end.unrecorded = `the changes could not be recorded: ${e.message}`
  } finally { clearTimeout(giveUp) }
}

const seenIn = job => mateOf(job).read(name => inJob(job.id, name))

export function signalOf(reply) {
  const first = String(reply).split('\n').find(l => l.trim()) || ''
  return /^[\s>*_#`]*(HELP|QUESTION|BLOCKED)[*_`]*\s*:/.exec(first)?.[1].toLowerCase() || null
}

// How a job stands, without its changes. Whether it is live is read first: a job that ends in between then has its end.
function stateOf(id) {
  const job = requireJob(id)
  const live = isLive(id)
  const end = load(id, 'end.json')
  const seen = seenIn(job)
  const reply = live ? '' : text(id, 'reply.md').trim()
  const out = { ok: true, job: id, with: job.with, mode: job.mode, status: 'running', session: seen.session || job.session, seconds: Math.round(((end?.endedAt || Date.now()) - job.startedAt) / 1000) }
  if (live) return { job, end, reply, out }
  // A reply that made it out before a stop still counts as finished work.
  const finished = end?.exit === 0 && reply && !end.error
  out.status = !end ? 'lost' : finished && !end.unrecorded ? 'done' : end.stopped || 'failed'
  out.ok = out.status === 'done'
  if (finished) out.signal = signalOf(reply)
  if (seen.refused.length) out.refused = seen.refused
  if (out.status === 'lost') out.reason = 'the runner of this job is gone (a restart, or it was killed), so nothing recorded how it ended. Run stop: it ends whatever is left and records what changed'
  else if (out.status === 'stopped') out.reason = 'stopped on request'
  else if (out.status === 'timed-out') out.reason = `ran past its limit of ${job.limitMin} min`
  else if (finished && end.unrecorded) out.reason = `${mateOf(job).label} finished, but ${end.unrecorded}`
  else if (!out.ok) out.reason = end.error || seen.error || (seen.cutOff && `${mateOf(job).label} kept stopping at actions that need an approval (${seen.refused.join(', ')}), which nobody can give here`) || oneLine(text(id, 'stderr.log').trim().split('\n').slice(-3).join(' ')) || (end.exit === 0 ? `${mateOf(job).label} ended without an answer` : `the CLI exited with ${end.exit}`)
  return { job, end, reply, out }
}

// The write jobs this one continues, newest first. `joined`: nobody changed the tree between that job and the next.
function earlierJobs(job) {
  const out = []
  for (let next = job; ;) {
    const j = next.continues && load(next.continues, 'job.json')
    const after = j && load(j.id, 'end.json')?.after
    if (!after || j.root !== job.root) return out
    out.push({ before: j.before, after, joined: after === next.before })
    next = j
  }
}

async function resultOf(id) {
  const { job, end, reply, out } = stateOf(id)
  if (out.status === 'running') return out
  if (end?.after) {
    const { changed, unclear } = await changesOf(job, end)
    out.changed = changed.map(c => ({ change: c.change, path: show(c.path) }))
    if (unclear.length) out.unclear = unclear.map(c => show(c.path))
    const diff = from => `git --git-dir="${slash(storeOf(job.root))}" diff ${from} ${end.after}`
    out.diff = diff(job.before)
    const chain = earlierJobs(job)
    if (chain.length && chain.every(c => c.joined)) out.diffAll = diff(chain.at(-1).before)
    else if (chain.length) out.earlierDiffs = chain.map(c => `git --git-dir="${slash(storeOf(job.root))}" diff ${c.before} ${c.after}`)
    if (end.head !== job.head) out.warning = `HEAD moved while the job ran: ${job.head} to ${end.head}`
    if (end.late) out.warning = 'recorded only when the job was stopped: edits others made since it started are counted too'
  } else if (end?.unrecorded) out.warning = end.unrecorded
  out.replyFile = slash(inJob(id, 'reply.md'))
  out.reply = reply.length > REPLY_MAX ? `${reply.slice(0, REPLY_MAX)}\n[cut: read replyFile for the rest]` : reply
  return out
}

async function wait(o) {
  const { id } = requireJob(o.job)
  const until = Date.now() + Number(o['max-s'] ?? 3600) * 1000
  for (;;) {
    const live = isLive(id)
    if (live && Date.now() < until) { await sleep(500); continue }
    if (!live && await mayBeLive(id)) continue
    return resultOf(id)
  }
}

async function stop(o) {
  const job = requireJob(o.job)
  const { id } = job
  if (isLive(id)) {
    fs.writeFileSync(inJob(id, 'stop'), '')
    const r = await wait({ job: id, 'max-s': 60 })
    if (r.status === 'running') throw new Problem(`job ${id} has not stopped after 60 s; it keeps trying`)
    if (r.status !== 'lost') return { ...r, ok: true }
  }
  if (!load(id, 'end.json')) await settle(job)
  return { ...await resultOf(id), ok: true }
}
// A lost job: end what is left of it, then record what its runner could not.
async function settle(job) {
  const left = leftoverOf(job.id)
  if (left && !left.certain) throw new Problem(`process ${left.pid} may still belong to job ${job.id}, but its command line cannot be read. Check it, end it if it does, and try again`)
  if (left) {
    killTree(left.pid)
    for (let i = 0; i < 50 && leftoverOf(job.id); i++) await sleep(200)
    if (leftoverOf(job.id)) throw new Problem(`process ${left.pid} of job ${job.id} does not stop`)
  }
  const end = { exit: null, stopped: 'stopped', error: null, late: true }
  if (job.mode === 'write') {
    await withTree(job.root, 'stop', async before => {
      if (before === job.id) await record(job, end)
      else end.unrecorded = 'the changes could not be recorded: another job has written in this tree since'
    })
  }
  save(job.id, 'end.json', { ...end, endedAt: Date.now() })
}

async function undo(o) {
  const job = requireJob(o.job)
  const { root } = job
  if (isLive(job.id) || leftoverOf(job.id)) throw new Problem(`job ${job.id} is still running: stop it first`)
  const end = load(job.id, 'end.json')
  if (!end?.after) throw new Problem(`job ${job.id} has no recorded changes to take back`)
  return withTree(root, 'undo', async (_before, stillOurs) => {
    const { changed } = await changesOf(job, end)
    const names = list => list.map(c => show(c.path))
    if (end.late && !o.force) return { ok: false, error: 'this job was recorded late, so edits others made since it started are counted as its own. Nothing was undone. --force takes back everything listed', files: names(changed) }
    const now = await snapshot(root)

    // The tree as it should become: as it is now, with the job's paths as they were. Git then moves the folder from the
    // one to the other as in a checkout: it checks every path first, and never writes through a link.
    const env = { GIT_INDEX_FILE: path.join(treeDir(root), 'target-index') }
    const lines = [...changed.filter(c => c.change === 'A').map(c => `0 ${'0'.repeat(c.blob.length)}\t${c.path}\0`),
      ...changed.filter(c => c.change !== 'A').map(c => `${c.mode} ${c.blob}\t${c.path}\0`)]
    await inStore(root, ['read-tree', now], { env })
    await inStore(root, ['update-index', '-z', '--index-info'], { env, input: lines.join('') })
    const target = (await inStore(root, ['write-tree'], { env })).trim()
    fs.rmSync(env.GIT_INDEX_FILE, { force: true })

    // Whatever that would cost someone else: the job's files edited since, files now in the way of one coming back.
    const since = new Set((await changesBetween(root, end.after, now)).map(c => c.path))
    const its = new Set(changed.map(c => c.path))
    const present = new Set(fields(await inStore(root, ['ls-files', '-z'])))
    const lost = [...changed.filter(c => since.has(c.path) || (c.change === 'D' && !present.has(c.path) && onDisk(root, c.path)?.isFile())),
      ...(await changesBetween(root, now, target)).filter(c => !its.has(c.path))]
    if (lost.length && !o.force) return { ok: false, error: 'these files changed after the job finished, so nothing was undone. --force discards those later changes too', files: names(lost) }

    stillOurs()
    await inStore(root, ['read-tree', '-m', '-u', now, target])
    const left = await changesBetween(root, target, await snapshot(root))
    if (left.length) return { ok: false, error: 'some files could not be put back; another program may have them open', files: names(left) }
    return { ok: true, job: job.id, undone: changed.map(c => ({ change: c.change, path: show(c.path) })) }
  })
}

async function jobs(o) {
  const dir = o.dir ? path.resolve(o.dir) : null
  const root = dir && ((await topLevel(dir)) || dir)
  const found = jobIds().map(id => load(id, 'job.json')).filter(j => j && (!root || samePath(j.root || j.dir, root)))
    .sort((a, b) => b.startedAt - a.startedAt).slice(0, 20)
  return { ok: true, jobs: found.map(j => {
    const { status, signal, session, seconds } = stateOf(j.id).out
    return { job: j.id, with: j.with, status, signal, dir: j.dir, started: new Date(j.startedAt).toISOString(), seconds, continues: j.continues, session }
  }) }
}

// Asks a CLI something about itself; this is no job.
function asker(mate) {
  const [cmd, ...pre] = mate.program()
  const ask = (...args) => spawnSync(cmd, [...pre, ...args], { encoding: 'utf8', env: { ...process.env, ...mate.env }, maxBuffer: 64e6, timeout: 30e3, windowsHide: true })
  return Object.assign(ask, { program: slash(pre[0] || cmd) })
}

function models(o) {
  const mate = teammate(o.with)
  const r = asker(mate)(...mate.models.args)
  let found = []
  try { found = mate.models.read(r.stdout) } catch { /* not in the form we know */ }
  if (!found.length) throw new Problem(`${mate.label}'s list of models could not be read. ${oneLine(r.error?.message || r.stderr)}`)
  return { ok: true, with: o.with, models: found }
}

function doctor(o) {
  const check = mate => {
    try {
      const ask = asker(mate)
      const version = ask('--version')
      if (version.status !== 0) return { ok: false, error: `it does not run: ${oneLine(version.error?.message || version.stderr)}` }
      const ok = ask(...mate.login.args).status === 0
      return { ok, program: ask.program, version: version.stdout.trim(), loggedIn: ok, ...(ok ? {} : { fix: mate.login.fix }) }
    } catch (e) { return { ok: false, error: oneLine(e.message) } }
  }
  const teammates = o.with ? { [o.with]: check(teammate(o.with)) } : Object.fromEntries(Object.entries(TEAMMATES).map(([name, mate]) => [name, check(mate)]))
  return { ok: Object.values(teammates).some(t => t.ok), teammates }
}

// ---- command line ----

const COMMANDS = {
  doctor: [doctor, 'with'], models: [models, 'with'], wait: [wait, 'job', 'max-s'], stop: [stop, 'job'], undo: [undo, 'job', '!force'], jobs: [jobs, 'dir'],
  start: [start, 'with', 'mode', 'dir', 'brief', 'continue', 'base', 'commit', '!uncommitted', 'model', 'effort', 'limit-min'],
  'run-job': [o => runJob(o).catch(e => save(o.job, 'end.json', { exit: null, stopped: null, error: oneLine(e.message), endedAt: Date.now() })).finally(() => process.exit()), 'job'],
}
async function main([name, ...args]) {
  if (!name || name === 'help' || name === '--help') return void process.stdout.write(USAGE)
  let out
  try {
    if (!Object.hasOwn(COMMANDS, name)) throw new Problem(`unknown command: ${name}. Try --help`)
    const [run, ...names] = COMMANDS[name]
    const options = Object.fromEntries(names.map(n => (n[0] === '!' ? [n.slice(1), { type: 'boolean' }] : [n, { type: 'string' }])))
    out = await run(parseArgs({ args, options }).values)
  } catch (e) {
    out = { ok: false, error: oneLine(e.message) }
  }
  if (!out) return
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`)
  if (out.error) process.exitCode = 1
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(SELF)) await main(process.argv.slice(2))
