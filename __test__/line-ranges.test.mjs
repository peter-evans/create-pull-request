import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {getLineRanges} from '../lib/line-ranges.js'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'cpr-lines-'))
  t.after(() => rmSync(cwd, {recursive: true, force: true}))
  const git = (...args) =>
    execFileSync('git', args, {cwd, encoding: 'utf8'}).trim()
  git('init', '-q')
  git('config', 'user.name', 'Fixture')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  function commit() {
    git('add', '.')
    git('commit', '-qm', 'test')
    return git('rev-parse', 'HEAD')
  }
  return {
    cwd,
    commit,
    write: (file, content) => writeFileSync(join(cwd, file), content)
  }
}

test('returns only old and new line ranges for committed text changes', async t => {
  const {cwd, commit, write} = fixture(t)
  write('a file', '--counter\nkeep\nbefore')
  const base = commit()
  write('a file', '++counter\nkeep\nafter\nextra')
  write('binary', Buffer.from([0, 1]))
  write('new', 'first')
  const head = commit()
  write('new', 'ignored worktree changes')
  assert.deepEqual(JSON.parse(await getLineRanges(cwd, base, head)), [
    {
      path: 'a file',
      added: [
        [1, 1],
        [3, 4]
      ],
      removed: [
        [1, 1],
        [3, 3]
      ]
    },
    {path: 'new', added: [[1, 1]], removed: []}
  ])
  assert.equal(await getLineRanges(cwd, base, base), '[]')
})

test('omits unavailable or oversized diffs instead of returning partial data', async t => {
  const {cwd, commit, write} = fixture(t)
  write('a', 'before')
  const base = commit()
  write('a', 'x'.repeat(1024 * 1024))
  const head = commit()
  assert.equal(await getLineRanges(cwd, base, head), undefined)
  assert.equal(await getLineRanges(cwd, 'missing', head), undefined)
})

test('omits output above the JSON limit even with a small diff', async t => {
  const {cwd, commit, write} = fixture(t)
  const lines = word =>
    Array.from({length: 3500}, (_, i) => word + '\nkeep ' + i + '\n').join('')
  write('file', lines('old'))
  const base = commit()
  write('file', lines('new'))
  const head = commit()
  assert.equal(await getLineRanges(cwd, base, head), undefined)
})
