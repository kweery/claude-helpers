import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { alive, base, project } from './helper.mjs'

const agy = () => project({ mate: 'antigravity' })
const settings = (p, id) => JSON.parse(p.inJob(id, 'settings.json'))
const runs = (p, id) => JSON.parse(p.inJob(id, 'fake-runs.json'))

describe('Antigravity', { concurrency: 3 }, () => {
  test('a write job runs in the sandbox, reports its changes, and can be taken back', async () => {
    const p = agy()
    p.write('mine.txt', 'mine, unfinished\n')
    const r = await p.finish('write', { write: { 'a.txt': 'A\n' } }, ['--model', 'm1', '--effort', 'high'])
    assert.deepEqual([r.status, r.with, r.changed], ['done', 'antigravity', [{ change: 'M', path: 'a.txt' }]])
    assert.match(p.command(r.job), /--sandbox --mode accept-edits .*--model m1 --effort high/)
    assert.doesNotMatch(p.command(r.job), /skip-permissions/)
    assert.equal(runs(p, r.job)[0].updates, 'off', 'an update must not be cut off when the job ends')
    const { toolPermission, enableTerminalSandbox, allowNonWorkspaceAccess, permissions } = settings(p, r.job)
    assert.deepEqual([toolPermission, enableTerminalSandbox, allowNonWorkspaceAccess, permissions], ['proceed-in-sandbox', true, false, { deny: ['command(regex:git(\\.exe)?( .*)? (push|commit)( .*)?)'] }])
    assert.match(p.prompt(r.job), /not yours[^]*mine\.txt[^]*Nobody can approve/)
    assert.ok((await p.run(['undo', '--job', r.job])).ok)
    assert.deepEqual([p.read('a.txt'), p.read('mine.txt')], ['a\n', 'mine, unfinished\n'])
  })

  test('questions and reviews may not write in the project', async () => {
    const p = agy()
    for (const mode of ['read', 'review']) {
      const r = await p.finish(mode, {})
      const { deny } = settings(p, r.job).permissions
      assert.ok(deny.some(rule => /^write_file\(.*\/repo \d+\)$/.test(rule)), `${mode}: ${deny}`)
    }
  })

  test('a review without a brief is told what to look at', async () => {
    const p = agy()
    const s = await p.run(['start', '--with', 'antigravity', '--mode', 'review', '--dir', p.dir, '--base', 'main'], { env: { FAKE_PLAN: '{"reply":"- [P1] Bug"}' } })
    assert.equal((await p.run(['wait', '--job', s.job, '--max-s', '30'])).reply, '- [P1] Bug')
    assert.match(p.prompt(s.job), /git diff main\.\.\.HEAD[^]*The whole change\./)
  })

  test('the reply is what it said after its last action, so a signal is seen', async () => {
    const r = await agy().finish('write', { reply: 'HELP: run npm install' })
    assert.deepEqual([r.reply, r.signal, r.refused], ['HELP: run npm install', 'help', undefined])
    const waited = await agy().finish('write', { waiting: true, reply: 'HELP: run npm install' })
    assert.deepEqual([waited.reply, waited.signal], ['HELP: run npm install', 'help'])
  })

  test('what it said along the way is not an answer', async () => {
    const r = await agy().finish('read', { reply: '' })
    assert.deepEqual([r.status, r.reply], ['failed', ''])
    assert.match(r.reason, /without an answer/)
  })

  test('a run that ends at a refused action goes on in the same session', async () => {
    const p = agy()
    const r = await p.finish('write', { write: { 'a.txt': 'A\n' }, refuse: 2, reply: 'HELP: run npm install' })
    assert.deepEqual([r.status, r.signal, r.refused, r.changed.length], ['done', 'help', ['command'], 1])
    assert.deepEqual(runs(p, r.job).map(x => x.conversation), [null, 'conversation-1', 'conversation-1'])
    assert.match(runs(p, r.job)[1].content, /was refused[^]*HELP:/)
  })

  test('one that keeps being refused fails and says why, also though the CLI calls it a success', async () => {
    const p = agy()
    const r = await p.finish('write', { write: { 'a.txt': 'A\n' }, refuse: 99 })
    assert.deepEqual([r.ok, r.status, r.reply, r.changed.length], [false, 'failed', '', 1])
    assert.match(r.reason, /need an approval \(command\)/)
    assert.equal(runs(p, r.job).length, 4)
  })

  test('when taking it up again fails, that is the reason given, and it is not tried on and on', async () => {
    const p = agy()
    const r = await p.finish('write', { write: { 'a.txt': 'A\n' }, refuse: 1, crashAt: 2, crash: 'conversation store is locked' })
    assert.deepEqual([r.status, r.reason, r.changed.length], ['failed', 'conversation store is locked', 1])
    assert.equal(runs(p, r.job).length, 2)
    const silent = await p.finish('read', { refuse: 1, crashAt: 2 })
    assert.match(silent.reason, /exited with 7/, 'not what the run before it said')
  })

  test('a runner that wakes up after its job was settled leaves it at that', async () => {
    const p = agy()
    const s = await p.start('write', { refuse: 1, settle: true })
    const pid = () => { try { return JSON.parse(p.inJob(s.job, 'processes.json')).runner } catch { return null } }
    for (let i = 0; i < 100 && !(pid() && !alive(pid())); i++) await new Promise(r => setTimeout(r, 100))
    assert.equal(alive(pid()), false)
    assert.equal(runs(p, s.job).length, 1, 'it does not go on')
    assert.equal(JSON.parse(p.inJob(s.job, 'end.json')).late, true, 'and does not write over the record')
  })

  test('trouble in the job\'s own folder does not cost the record of what changed', async () => {
    const p = agy()
    const r = await p.finish('write', { write: { 'a.txt': 'A\n' }, refuse: 1, breakInput: true })
    assert.deepEqual([r.status, r.changed], ['failed', [{ change: 'M', path: 'a.txt' }]])
    assert.ok((await p.run(['undo', '--job', r.job])).ok)
    assert.equal(p.read('a.txt'), 'a\n')
  })

  test('failures say why', async () => {
    const p = agy()
    const failed = await p.finish('read', { fail: 'quota exhausted' })
    assert.deepEqual([failed.status, failed.reason], ['failed', 'quota exhausted'])
  })

  test('a job continues in its session, in its own folder and with the same teammate only', async () => {
    const [p, other] = [agy(), agy()]
    const first = await p.finish('write', { write: { 'a.txt': 'A\n' } })
    const next = await p.finish('read', {}, ['--continue', first.job])
    assert.equal(next.session, first.session)
    assert.match(p.command(next.job), /--conversation conversation-1/)
    assert.ok(settings(p, next.job).permissions.deny.some(rule => rule.startsWith('write_file(')), 'reading only, though the first job could write')
    const go = (...args) => p.run(['start', '--continue', first.job, '--brief', '-', ...args], { stdin: 'Go on.' })
    assert.match((await go('--dir', other.dir)).error, /folder it began in/)
    assert.match((await go('--with', 'codex')).error, /was Antigravity's/)
  })

  test('one writer at a time in a tree, whoever it is; stop ends the CLI and what it started', async () => {
    const p = agy()
    const pidFile = path.join(base, 'agy-child-pid')
    const s = await p.start('write', { write: { 'a.txt': 'half' }, child: pidFile, sleep: 60000 })
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise(r => setTimeout(r, 100))
    assert.match((await p.start('write', {}, ['--with', 'codex'])).error, /already writing/)
    const r = await p.run(['stop', '--job', s.job])
    assert.deepEqual([r.status, r.changed], ['stopped', [{ change: 'M', path: 'a.txt' }]])
    await new Promise(r => setTimeout(r, 300))
    assert.equal(alive(Number(fs.readFileSync(pidFile, 'utf8'))), false)
    assert.equal(runs(p, s.job).length, 1, 'a stopped job is not taken up again')
  })
})
