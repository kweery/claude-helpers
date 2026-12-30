import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { describe, test } from 'node:test'
import { project } from './helper.mjs'

describe('what a job changed, and undo', { concurrency: 3 }, () => {
  test('a write job reports exactly what the teammate changed, not the work that was already there', async () => {
    const p = project()
    p.write('mine.txt', 'mine, unfinished\n'); p.write('untracked.txt', 'also mine\n')
    const r = await p.finish('write', { write: { 'a.txt': 'A\n', 'new file.txt': 'n\n' }, delete: ['b.txt'] })
    assert.equal(r.status, 'done')
    assert.deepEqual(r.changed, [{ change: 'M', path: 'a.txt' }, { change: 'D', path: 'b.txt' }, { change: 'A', path: 'new file.txt' }])
    assert.match(p.prompt(r.job), /not yours[^]*mine\.txt[^]*untracked\.txt/)
    assert.equal(p.git('diff', '--cached', '--name-only'), '', 'the real index is untouched')
    assert.match(execFileSync(r.diff, { shell: true, encoding: 'utf8' }), /\+A/)
  })

  test('undo takes back the job\'s changes and keeps uncommitted work byte for byte', async () => {
    const p = project({ crlf: true })
    p.write('mine.txt', 'mine\r\nmixed\nendings\r\n'); p.write('untracked.txt', 'also\r\nmine\n')
    p.write('b.txt', 'staged\n'); p.git('add', 'b.txt')
    const r = await p.finish('write', { write: { 'a.txt': 'A\n', 'mine.txt': 'x', 'new.txt': 'n' }, delete: ['untracked.txt'] })
    const u = await p.run(['undo', '--job', r.job])
    assert.ok(u.ok, u.error)
    assert.equal(p.read('mine.txt'), 'mine\r\nmixed\nendings\r\n')
    assert.equal(p.read('untracked.txt'), 'also\r\nmine\n')
    assert.equal(p.read('a.txt').trim(), 'a')
    assert.equal(fs.existsSync(p.file('new.txt')), false)
    assert.equal(p.git('diff', '--cached', '--name-only').trim(), 'b.txt', 'staged work stays staged')
  })

  test('undo refuses when a file was edited after the job finished, unless forced', async () => {
    const p = project()
    const r = await p.finish('write', { write: { 'a.txt': 'A\n' } })
    p.write('a.txt', 'edited since\n')
    const no = await p.run(['undo', '--job', r.job])
    assert.deepEqual([no.ok, no.files, p.read('a.txt')], [false, ['a.txt'], 'edited since\n'])
    assert.ok((await p.run(['undo', '--job', r.job, '--force'])).ok)
    assert.equal(p.read('a.txt'), 'a\n')
  })

  test('undo works in a repo with no commit yet', async () => {
    const p = project()
    p.git('update-ref', '-d', 'HEAD')
    const r = await p.finish('write', { write: { 'a.txt': 'A\n' } })
    assert.deepEqual(r.changed, [{ change: 'M', path: 'a.txt' }])
    assert.ok((await p.run(['undo', '--job', r.job])).ok)
    assert.equal(p.read('a.txt'), 'a\n')
  })

  // Each of these once lost or damaged someone's work, or hid a change.

  test('a private file is kept when the teammate removes the rule that ignored it', async () => {
    const p = project()
    p.write('.gitignore', 'private.txt\nbuild/\n'); p.write('private.txt', 'secret\n')
    fs.mkdirSync(p.file('build')); p.write('build/out.js', 'out\n')
    const r = await p.finish('write', { write: { '.gitignore': '', 'new.txt': 'n' } })
    assert.deepEqual(r.changed.map(c => c.path), ['.gitignore', 'new.txt'])
    assert.deepEqual(r.unclear, ['build/out.js', 'private.txt'])
    assert.ok((await p.run(['undo', '--job', r.job])).ok)
    assert.deepEqual([p.read('private.txt'), p.read('build/out.js'), p.read('.gitignore')], ['secret\n', 'out\n', 'private.txt\nbuild/\n'])
  })

  test('undo does not write through a link the teammate put in place of a file', async t => {
    const p = project()
    try { fs.symlinkSync('b.txt', p.file('probe')); fs.rmSync(p.file('probe')) } catch { return t.skip('no right to create links here') }
    p.git('config', 'core.symlinks', 'true')
    p.write('a.txt', 'a, unfinished\n')
    const r = await p.finish('write', { delete: ['a.txt'], link: { 'a.txt': 'b.txt' } })
    assert.ok((await p.run(['undo', '--job', r.job])).ok)
    assert.deepEqual([p.read('a.txt'), p.read('b.txt'), fs.lstatSync(p.file('a.txt')).isSymbolicLink()], ['a, unfinished\n', 'b\n', false])
  })

  test('undo gives each file its own content back, however git lists it', async () => {
    const p = project()
    p.git('rm', '-q', '--cached', 'a.txt'); p.write('a.txt', 'a, unstaged\n'); p.write('z.txt', 'z\n')
    p.write('constructor', 'c\n'); p.git('add', 'constructor')
    const r = await p.finish('write', { write: { 'a.txt': 'x', 'z.txt': 'x', constructor: 'x' } })
    const u = await p.run(['undo', '--job', r.job])
    assert.ok(u.ok, u.error)
    assert.deepEqual([p.read('a.txt'), p.read('z.txt'), p.read('constructor')], ['a, unstaged\n', 'z\n', 'c\n'])
  })

  test('a change of line endings only is reported and undone', async () => {
    const p = project()
    p.write('.gitattributes', '* text\n'); p.git('add', '-A'); p.git('commit', '-qm', 'text')
    const r = await p.finish('write', { write: { 'a.txt': 'a\r\n' } })
    assert.deepEqual(r.changed, [{ change: 'M', path: 'a.txt' }])
    assert.ok((await p.run(['undo', '--job', r.job])).ok)
    assert.equal(p.read('a.txt'), 'a\n')
  })

  test('files git was told not to look at, or tracks although ignored, are covered too', async () => {
    const p = project()
    p.write('.gitignore', 'kept.log\n'); p.write('kept.log', 'log\n'); p.git('add', '-f', 'kept.log', '.gitignore'); p.git('commit', '-qm', 'log')
    p.git('update-index', '--assume-unchanged', 'a.txt'); p.write('a.txt', 'local setting\n')
    const r = await p.finish('write', { write: { 'a.txt': 'x', 'kept.log': 'x' } })
    assert.deepEqual(r.changed.map(c => c.path), ['a.txt', 'kept.log'])
    assert.ok((await p.run(['undo', '--job', r.job])).ok)
    assert.deepEqual([p.read('a.txt'), p.read('kept.log')], ['local setting\n', 'log\n'])
  })

  test('undo turns a folder back into the file it replaced', async () => {
    const p = project()
    p.write('a.txt', 'a, unfinished\n')
    const r = await p.finish('write', { delete: ['a.txt'], mkdir: ['a.txt'], write: { 'a.txt/inner.txt': 'x' } })
    const u = await p.run(['undo', '--job', r.job])
    assert.ok(u.ok, u.error)
    assert.equal(p.read('a.txt'), 'a, unfinished\n')
  })

  test('undo survives git cleaning up its objects, and leaves none of its own in the project', async () => {
    const p = project()
    p.write('mine.txt', 'mine, unfinished\n')
    const r = await p.finish('write', { write: { 'a.txt': 'A\n', 'mine.txt': 'x' } })
    assert.equal(p.git('fsck', '--unreachable', '--no-reflogs').trim(), '')
    p.git('gc', '-q', '--prune=now')
    const u = await p.run(['undo', '--job', r.job])
    assert.ok(u.ok, u.error)
    assert.deepEqual([p.read('a.txt'), p.read('mine.txt')], ['a\n', 'mine, unfinished\n'])
  })

  test('undo refuses to remove a folder someone made where the job deleted a file', async () => {
    const p = project()
    const r = await p.finish('write', { delete: ['a.txt'] })
    fs.mkdirSync(p.file('a.txt')); p.write('a.txt/new.txt', 'new work\n')
    const no = await p.run(['undo', '--job', r.job])
    assert.deepEqual([no.ok, no.files, p.read('a.txt/new.txt')], [false, ['a.txt/new.txt'], 'new work\n'])
  })

  test('a file that became ignored between two jobs is no longer recorded', async () => {
    const p = project()
    p.write('local.json', '{}\n')
    const first = await p.finish('write', { write: { 'local.json': 'x' } })
    assert.deepEqual(first.changed, [{ change: 'M', path: 'local.json' }])
    p.write('.gitignore', 'local.json\n'); p.write('local.json', 'secret\n')
    const next = await p.finish('write', { write: { 'local.json': 'y', 'a.txt': 'A\n' } })
    assert.deepEqual(next.changed, [{ change: 'M', path: 'a.txt' }])
    assert.doesNotMatch(execFileSync(next.diff, { shell: true, encoding: 'utf8' }), /secret/)
  })

  test('a link comes back as a link, also where the project writes links as text', async t => {
    const p = project()
    p.git('config', 'core.symlinks', 'false')
    try { fs.symlinkSync('b.txt', p.file('link')) } catch { return t.skip('no right to create links here') }
    const r = await p.finish('write', { delete: ['link'] })
    assert.ok((await p.run(['undo', '--job', r.job])).ok)
    assert.equal(fs.readlinkSync(p.file('link')), 'b.txt')
  })
})
