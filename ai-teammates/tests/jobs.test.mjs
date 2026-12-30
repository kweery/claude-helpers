import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { signalOf } from '../scripts/teammate.mjs'
import { alive, base, project } from './helper.mjs'

describe('jobs', { concurrency: 3 }, () => {
  test('a job continues in the same session', async () => {
    const p = project()
    const first = await p.finish('write', { write: { 'a.txt': 'A\n' }, reply: 'HELP: run npm test' }, ['--model', 'm1'])
    assert.equal(first.signal, 'help')
    const next = await p.finish('write', { write: { 'a.txt': 'AA\n' } }, ['--continue', first.job])
    assert.equal(next.session, first.session)
    assert.match(p.command(next.job), /exec -s workspace-write resume session-1 .*-m m1/)
    assert.deepEqual(next.changed, [{ change: 'M', path: 'a.txt' }])
    assert.ok((await p.run(['undo', '--job', next.job])).ok)
    assert.equal(p.read('a.txt'), 'A\n', 'undo takes back one job at a time')
  })

  test('only a write job may write, and no job may leave the sandbox', async () => {
    const p = project()
    const [read, write] = [await p.finish('read', {}), await p.finish('write', {})]
    assert.match(p.command(read.job), /-s read-only .*approval_policy="never"/)
    assert.match(p.command(write.job), /-s workspace-write .*approval_policy="never"/)
    assert.equal('changed' in read, false)
  })

  test('review: the native one without a brief, an instructed one with', async () => {
    const p = project()
    const s = await p.run(['start', '--with', 'codex', '--mode', 'review', '--dir', p.dir, '--base', 'main'], { env: { FAKE_PLAN: '{"reply":"- [P1] Bug"}' } })
    const r = await p.run(['wait', '--job', s.job, '--max-s', '30'])
    assert.equal(r.reply, '- [P1] Bug')
    assert.match(p.command(s.job), /exec review --base main .*sandbox_mode="read-only"/)
    const focused = await p.finish('review', {}, ['--commit', 'HEAD~1'])
    assert.match(p.prompt(focused.job), /git show HEAD~1[^]*Do it\./)
    assert.match(p.command(focused.job), /exec -s read-only/)
  })

  test('one writer at a time in a tree; a reader is welcome', async () => {
    const p = project()
    const first = await p.start('write', { sleep: 20000 })
    assert.match((await p.start('write', {})).error, /already writing/)
    assert.equal((await p.finish('read', {})).status, 'done')
    assert.match((await p.run(['undo', '--job', first.job])).error, /still running/)
    assert.equal((await p.run(['stop', '--job', first.job])).status, 'stopped')
  })

  test('stop ends the CLI and what it started, and still reports the changes', async () => {
    const p = project()
    const pidFile = path.join(base, 'child-pid')
    const s = await p.start('write', { write: { 'a.txt': 'half' }, child: pidFile, sleep: 60000 })
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise(r => setTimeout(r, 100))
    const r = await p.run(['stop', '--job', s.job])
    assert.equal(r.status, 'stopped')
    assert.deepEqual(r.changed, [{ change: 'M', path: 'a.txt' }])
    await new Promise(r => setTimeout(r, 300))
    assert.equal(alive(Number(fs.readFileSync(pidFile, 'utf8'))), false)
  })

  test('a job past its limit is stopped', async () => {
    const p = project()
    const r = await p.finish('read', { sleep: 60000 }, ['--limit-min', '0.02'])
    assert.deepEqual([r.status, r.ok], ['timed-out', false])
  })

  test('failures say why', async () => {
    const p = project()
    const failed = await p.finish('read', { fail: 'usage limit reached' })
    assert.deepEqual([failed.status, failed.reason], ['failed', 'usage limit reached'])
    const empty = await p.finish('read', { reply: '' })
    assert.equal(empty.status, 'failed')
    assert.match(empty.reason, /without an answer/)
  })

  test('the doctor looks at every teammate, and one that is missing does not hide the other', async () => {
    const p = project()
    const { ok, teammates } = await p.run(['doctor'], { env: { AI_TEAMMATES_CODEX: '', PATH: base, Path: base } })
    assert.deepEqual([ok, teammates.codex.ok, teammates.antigravity.ok], [true, false, true])
    assert.match(teammates.codex.error, /not on PATH/)
    const out = await p.run(['doctor'], { env: { FAKE_LOGGED_OUT: '1' } })
    assert.equal(out.ok, false)
    assert.match(out.teammates.codex.fix, /codex login/)
    assert.match(out.teammates.antigravity.fix, /agy login/)
    assert.deepEqual(Object.keys((await p.run(['doctor', '--with', 'codex'])).teammates), ['codex'])
  })

  test('the models of a teammate are listed as --model and --effort take them', async () => {
    const p = project()
    assert.deepEqual((await p.run(['models', '--with', 'codex'])).models, [{ model: 'big', efforts: ['low', 'high'] }])
    assert.deepEqual((await p.run(['models', '--with', 'antigravity'])).models, [{ model: 'swift-2', efforts: ['low', 'high', 'xhigh'] }, { model: 'conductor', efforts: [] }])
    assert.match((await p.run(['models', '--with', 'codex'], { env: { FAKE_NO_MODELS: '1' } })).error, /could not be read/)
  })

  test('a continued job keeps model and effort; another model starts with its own effort', async () => {
    const p = project()
    const first = await p.finish('read', {}, ['--model', 'm1', '--effort', 'high'])
    const go = async (...args) => p.command((await p.finish('read', {}, ['--continue', first.job, ...args])).job)
    assert.match(await go(), /-m m1 .*effort="high"/)
    assert.match(await go('--effort', 'low'), /-m m1 .*effort="low"/)
    assert.doesNotMatch(await go('--model', 'm2'), /effort/)
  })

  test('bad requests are refused before anything starts', async () => {
    const p = project()
    const plain = fs.mkdtempSync(path.join(base, 'plain'))
    const no = async (args, why) => assert.match((await p.run(['start', '--with', 'codex', '--dir', p.dir, ...args], { stdin: ' ' })).error, why)
    await no(['--mode', 'write'], /--brief/)
    await no(['--mode', 'write', '--brief', '-'], /empty/)
    await no(['--mode', 'paint'], /--mode/)
    await no(['--mode', 'read', '--with', 'constructor'], /codex or antigravity/)
    await no(['--mode', 'review', '--base', '--output=x'], /base/)
    await no(['--mode', 'review', '--base', 'x', '--uncommitted'], /only one/)
    await no(['--mode', 'review', '--dir', plain], /git repository/)
    assert.match((await p.run(['wait', '--job', '../../etc'])).error, /no such job/)
    assert.equal((await p.run(['jobs', '--dir', p.dir])).jobs.length, 0)
  })

  test('signals are read from the first line only', () => {
    assert.equal(signalOf('\n**HELP:** run the tests\nmore'), 'help')
    assert.equal(signalOf('QUESTION: which one?'), 'question')
    assert.equal(signalOf('> BLOCKED: no access'), 'blocked')
    assert.equal(signalOf('## Summary\nHELP: is mentioned later'), null)
    assert.equal(signalOf('Helpful: yes'), null)
  })

  test('two writers started at the same moment: only one gets the tree', async () => {
    const p = project()
    const all = await Promise.all([1, 2, 3].map(() => p.start('write', { sleep: 15000 })))
    const won = all.filter(s => s.ok)
    for (const s of won) await p.run(['stop', '--job', s.job])
    assert.equal(won.length, 1)
  })

  test('a job whose changes could not be recorded is not called done', async () => {
    const p = project()
    const r = await p.finish('write', { mkdir: ['sub'], git: ['init', '-q', 'sub'], reply: 'All good.' })   // git refuses to add a repo without commits
    assert.deepEqual([r.ok, r.status, r.reply], [false, 'failed', 'All good.'])
    assert.match(r.reason, /could not be recorded/)
  })

  test('a job that lost its runner still blocks the tree; stop ends it and records what it did', async () => {
    const p = project()
    const s = await p.start('write', { write: { 'a.txt': 'half' }, sleep: 60000 })
    const info = path.join(p.home, 'jobs', s.job, 'processes.json')
    for (let i = 0; i < 150 && !(fs.existsSync(info) && p.read('a.txt') === 'half'); i++) await new Promise(r => setTimeout(r, 100))
    const { runner, cli } = JSON.parse(fs.readFileSync(info, 'utf8'))
    process.kill(runner, 'SIGKILL')
    await new Promise(r => setTimeout(r, 700))
    fs.utimesSync(path.join(p.home, 'jobs', s.job, 'beat'), 0, 0)   // as if a while went by
    assert.equal((await p.run(['wait', '--job', s.job, '--max-s', '1'])).status, 'lost')
    // On Windows the CLI ends together with its runner; elsewhere it runs on, and must keep the tree.
    if (alive(cli)) assert.match((await p.start('write', {})).error, /already writing/)
    const r = await p.run(['stop', '--job', s.job])
    assert.deepEqual([r.status, r.changed], ['stopped', [{ change: 'M', path: 'a.txt' }]])
    assert.equal(alive(cli), false)
    const no = await p.run(['undo', '--job', s.job])
    assert.match(no.error, /recorded late/, 'someone else may have made these changes')
    assert.ok((await p.run(['undo', '--job', s.job, '--force'])).ok)
    assert.equal(p.read('a.txt'), 'a\n')
  })

  test('a job that only looks quiet, as after sleep, keeps its tree', async () => {
    const p = project()
    const s = await p.start('write', { sleep: 30000 })
    const second = p.start('write', {})
    fs.utimesSync(path.join(p.home, 'jobs', s.job, 'beat'), 0, 0)
    assert.match((await second).error, /already writing/)
    await p.run(['stop', '--job', s.job])
  })

  test('a writer gets no network and no extra folders, whatever the user\'s settings say', async () => {
    const p = project()
    const r = await p.finish('write', {})
    assert.match(p.command(r.job), /network_access=false .*writable_roots=\[\]/)
  })

  test('a continued job also gives the changes since the first one began', async () => {
    const p = project()
    const first = await p.finish('write', { write: { 'a.txt': 'A\n' } })
    const next = await p.finish('write', { write: { 'b.txt': 'B\n' } }, ['--continue', first.job])
    const shown = execFileSync(next.diffAll, { shell: true, encoding: 'utf8' })
    assert.match(shown, /\+A[^]*\+B/)
    assert.equal('diffAll' in first, false)
    p.write('mine.txt', 'edited in between\n')
    const third = await p.finish('write', { write: { 'a.txt': 'AAA\n' } }, ['--continue', next.job])
    assert.deepEqual(['diffAll' in third, third.earlierDiffs.length], [false, 2], 'an edit in between is not shown as the teammate\'s')
  })
})
