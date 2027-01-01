import {GitCommandManager, logStream} from '../lib/git-command-manager'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

const REPO_PATH = '/git/local/repos/test-base'

// Returns what a function sends to the log, instead of printing it
async function captureLog(fn: () => unknown): Promise<string> {
  const chunks: Buffer[] = []
  const write = jest
    .spyOn(process.stdout, 'write')
    .mockImplementation((text, encoding) => {
      chunks.push(Buffer.from(text as string, encoding))
      return true
    })
  try {
    await fn()
  } finally {
    write.mockRestore()
  }
  return Buffer.concat(chunks).toString()
}

describe('git-command-manager integration tests', () => {
  let git: GitCommandManager

  beforeAll(async () => {
    git = await GitCommandManager.create(REPO_PATH)
    await git.checkout('main')
  })

  it('tests getCommit', async () => {
    const initialCommit = await git.getCommit('HEAD^^^')
    const emptyCommit = await git.getCommit('HEAD^^')
    const modifiedCommit = await git.getCommit('HEAD^')
    const headCommit = await git.getCommit('HEAD')

    expect(initialCommit.subject).toEqual('initial commit')
    expect(initialCommit.signed).toBeFalsy()
    expect(initialCommit.changes[0].mode).toEqual('100644')
    expect(initialCommit.changes[0].status).toEqual('A')
    expect(initialCommit.changes[0].path).toEqual('README→TEMP.md') // filename contains unicode

    expect(emptyCommit.subject).toEqual('empty commit for tests')
    expect(emptyCommit.tree).toEqual(initialCommit.tree) // empty commits have no tree and reference the parent's
    expect(emptyCommit.parents[0]).toEqual(initialCommit.sha)
    expect(emptyCommit.signed).toBeFalsy()
    expect(emptyCommit.changes).toEqual([])

    expect(modifiedCommit.subject).toEqual('add sparkles')
    expect(modifiedCommit.parents[0]).toEqual(emptyCommit.sha)
    expect(modifiedCommit.signed).toBeFalsy()
    expect(modifiedCommit.changes[0].mode).toEqual('100644')
    expect(modifiedCommit.changes[0].status).toEqual('M')
    expect(modifiedCommit.changes[0].path).toEqual('README→TEMP.md')

    expect(headCommit.subject).toEqual('rename readme')
    expect(headCommit.parents[0]).toEqual(modifiedCommit.sha)
    expect(headCommit.signed).toBeFalsy()
    expect(headCommit.changes[0].mode).toEqual('100644')
    expect(headCommit.changes[0].status).toEqual('A')
    expect(headCommit.changes[0].path).toEqual('README.md')
    expect(headCommit.changes[1].mode).toEqual('100644')
    expect(headCommit.changes[1].status).toEqual('D')
    expect(headCommit.changes[1].path).toEqual('README→TEMP.md')
  })
})

describe('git-command-manager getCommit integration tests with temporary repositories', () => {
  const IDENTITY = ['-c', 'user.name=test', '-c', 'user.email=test@example.com']
  const tempDirs: string[] = []

  async function createRepo(
    objectFormat: 'sha1' | 'sha256' = 'sha1'
  ): Promise<[GitCommandManager, string]> {
    const repoPath = fs.mkdtempSync(path.join(os.tmpdir(), 'cpr-'))
    tempDirs.push(repoPath)
    const git = await GitCommandManager.create(repoPath)
    await git.exec(['init', `--object-format=${objectFormat}`])
    return [git, repoPath]
  }

  async function commitAll(git: GitCommandManager, message: string) {
    await git.exec(['add', '-A'])
    await git.exec([...IDENTITY, 'commit', '-m', message])
  }

  afterAll(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, {recursive: true, force: true})
    }
  })

  it('tests getCommit with a SHA-256 repository', async () => {
    const [git, repoPath] = await createRepo('sha256')
    fs.writeFileSync(path.join(repoPath, 'modified.txt'), 'one\n')
    fs.writeFileSync(path.join(repoPath, 'deleted.txt'), 'gone\n')
    await commitAll(git, 'initial commit')
    fs.writeFileSync(path.join(repoPath, 'modified.txt'), 'two\n')
    fs.rmSync(path.join(repoPath, 'deleted.txt'))
    fs.writeFileSync(path.join(repoPath, 'added.txt'), 'new\n')
    await commitAll(git, 'change files')

    const commit = await git.getCommit('HEAD')

    expect(commit.sha).toHaveLength(64)
    expect(commit.tree).toHaveLength(64)
    expect(commit.parents[0]).toHaveLength(64)
    expect(commit.unparsedChanges).toEqual([])
    expect(commit.changes).toEqual([
      {
        mode: '100644',
        dstSha: await git.revParse('HEAD:added.txt'),
        status: 'A',
        path: 'added.txt'
      },
      {
        mode: '100644',
        dstSha: '0'.repeat(64),
        status: 'D',
        path: 'deleted.txt'
      },
      {
        mode: '100644',
        dstSha: await git.revParse('HEAD:modified.txt'),
        status: 'M',
        path: 'modified.txt'
      }
    ])
  })

  it('tests getCommit with a file type change', async () => {
    const [git, repoPath] = await createRepo()
    fs.writeFileSync(path.join(repoPath, 'target.txt'), 'target\n')
    fs.writeFileSync(path.join(repoPath, 'link'), 'not yet a link\n')
    await commitAll(git, 'initial commit')
    fs.rmSync(path.join(repoPath, 'link'))
    fs.symlinkSync('target.txt', path.join(repoPath, 'link'))
    await commitAll(git, 'replace file with symlink')

    const commit = await git.getCommit('HEAD')

    expect(commit.unparsedChanges).toEqual([])
    expect(commit.changes).toEqual([
      {
        mode: '120000',
        dstSha: await git.revParse('HEAD:link'),
        status: 'T',
        path: 'link'
      }
    ])
  })

  it('tests getCommit only returns parsed changes', async () => {
    const [git, repoPath] = await createRepo()
    const file = path.join(repoPath, 'file.txt')
    fs.writeFileSync(file, 'base\n')
    await commitAll(git, 'initial commit')
    await git.exec(['checkout', '-b', 'other'])
    fs.writeFileSync(file, 'other\n')
    await commitAll(git, 'change on other')
    await git.exec(['checkout', '-'])
    fs.writeFileSync(file, 'default\n')
    await commitAll(git, 'change on default')
    await git.exec([...IDENTITY, 'merge', 'other'], {allowAllExitCodes: true})
    fs.writeFileSync(file, 'resolved\n')
    await commitAll(git, 'merge with conflict resolution')

    // A merge commit that resolves a conflict has a combined diff entry
    const commit = await git.getCommit('HEAD')

    expect(commit.changes).toStrictEqual([])
    expect(commit.unparsedChanges).toHaveLength(1)
    expect(commit.unparsedChanges[0]).toMatch(/^::.* MM\tfile\.txt$/)
  })

  it('tests that commands in a commit message do not work in the log', async () => {
    const [git] = await createRepo()
    const text = 'text\r::set-output name=a::b ##[set-output name=a]b é'
    await git.exec([
      ...IDENTITY,
      'commit',
      '--allow-empty',
      '--cleanup=verbatim',
      '-m',
      text,
      '-m',
      `[command]hidden ${text}`
    ])

    let stdout = ''
    let subject = ''
    const log = await captureLog(async () => {
      stdout = (await git.exec(['reset', '--hard'])).stdout
      subject = (await git.getCommit('HEAD')).subject
    })

    expect(log).toContain(
      'text\r::set-outpu t name=a::b ##[set-outpu t name=a]b é'
    )
    expect(log).toMatch(/^\[command\].* show --raw /m)
    expect(log).not.toMatch(/hidden|set-output/)
    expect(stdout).toContain(text)
    expect(subject).toEqual(text)
  })

  it('tests that the log shows commands from Git hooks unchanged', async () => {
    const [git, repoPath] = await createRepo()
    const hooksPath = path.join(repoPath, '.git', 'hooks')
    fs.mkdirSync(hooksPath, {recursive: true})
    fs.writeFileSync(
      path.join(hooksPath, 'pre-commit'),
      '#!/bin/sh\necho "::error::a"\necho "::add-mask::b" >&2\n',
      {mode: 0o755}
    )

    const log = await captureLog(() =>
      git.exec([...IDENTITY, 'commit', '--allow-empty', '-m', 'message'])
    )

    expect(log).toContain('::error::a\n::add-mask::b\n')
  })
})

describe('logStream', () => {
  it('tests commands that are split between chunks', async () => {
    const text = '::set-output name=a::b ##[stop-commands]c'
    for (let i = 1; i < text.length; i++) {
      const log = await captureLog(() => {
        const stream = logStream()
        stream.write(text.slice(0, i))
        stream.write(text.slice(i))
      })

      expect(log).toEqual('::set-outpu t name=a::b ##[stop-command s]c')
    }
  })
})
