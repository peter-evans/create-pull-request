import {GitHubHelper} from '../lib/github-helper'
import {Commit, GitCommandManager} from '../lib/git-command-manager'

const mockOctokit = {
  rest: {
    git: {
      createBlob: jest.fn(),
      createTree: jest.fn(),
      createCommit: jest.fn(),
      createRef: jest.fn(),
      getRef: jest.fn(),
      updateRef: jest.fn()
    },
    repos: {
      getBranch: jest.fn()
    },
    pulls: {
      list: jest.fn()
    }
  }
}
jest.mock('../lib/octokit-client', () => ({
  Octokit: jest.fn(() => mockOctokit),
  throttleOptions: {},
  retryOptions: {}
}))
// Stops the errors that these tests cause from being shown on the CI run
jest.mock('@actions/core')
jest.mock('@octokit/request-error', () => ({RequestError: class {}}))
jest.mock('p-limit', () => () => (fn: () => unknown) => fn())

const NULL_SHA = '0000000000000000000000000000000000000000'

function makeCommit(changes: Commit['changes']): Commit {
  return {
    sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    tree: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    parents: ['cccccccccccccccccccccccccccccccccccccccc'],
    signed: false,
    subject: 'Test commit',
    body: '',
    changes,
    unparsedChanges: []
  }
}

describe('github-helper unit tests', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('findOpenPullNumber returns the number of the open pull request for the branch', async () => {
    mockOctokit.rest.pulls.list.mockResolvedValue({data: [{number: 42}]})
    const helper = new GitHubHelper('github.com', 'token')
    const number = await helper.findOpenPullNumber(
      'owner/repo',
      'owner/repo',
      'cpr-branch',
      'main'
    )
    expect(number).toBe(42)
    expect(mockOctokit.rest.pulls.list).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'owner',
        repo: 'repo',
        state: 'open',
        head: 'owner:cpr-branch',
        base: 'main'
      })
    )
  })

  test('findOpenPullNumber returns undefined when no pull request is found', async () => {
    mockOctokit.rest.pulls.list.mockRejectedValue(new Error('boom'))
    const helper = new GitHubHelper('github.com', 'token')
    const number = await helper.findOpenPullNumber(
      'owner/repo',
      'owner/repo',
      'cpr-branch',
      'main'
    )
    expect(number).toBeUndefined()
  })

  test('pushSignedCommits deletes a removed submodule instead of pointing it at the null sha', async () => {
    const {git: gitApi} = mockOctokit.rest
    gitApi.createBlob.mockResolvedValue({
      data: {sha: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'}
    })
    gitApi.createTree.mockResolvedValue({
      data: {sha: 'dddddddddddddddddddddddddddddddddddddddd'}
    })
    gitApi.createCommit.mockResolvedValue({
      data: {
        sha: 'ffffffffffffffffffffffffffffffffffffffff',
        tree: {sha: 'dddddddddddddddddddddddddddddddddddddddd'},
        verification: {verified: true, reason: 'valid'}
      }
    })
    gitApi.createRef.mockResolvedValue({})
    gitApi.getRef.mockRejectedValue(new Error('Not Found'))
    const git = {
      showFileAtRefBase64: jest.fn().mockResolvedValue('Y29udGVudA==')
    }

    const helper = new GitHubHelper('github.com', 'token')

    const baseCommit = makeCommit([])
    const commit = makeCommit([
      {
        mode: '160000',
        dstSha: NULL_SHA,
        status: 'D',
        path: 'submodules/removed'
      },
      {
        mode: '160000',
        dstSha: '1111111111111111111111111111111111111111',
        status: 'M',
        path: 'submodules/updated'
      },
      {
        mode: '100644',
        dstSha: '2222222222222222222222222222222222222222',
        status: 'M',
        path: '.gitmodules'
      }
    ])

    await helper.pushSignedCommits(
      git as unknown as GitCommandManager,
      [commit],
      baseCommit,
      '/repo',
      'owner/repo',
      'branch'
    )

    expect(gitApi.createTree).toHaveBeenCalledTimes(1)
    const {tree} = gitApi.createTree.mock.calls[0][0]
    expect(tree).toEqual([
      {
        path: 'submodules/removed',
        mode: '160000',
        sha: null,
        type: 'commit'
      },
      {
        path: 'submodules/updated',
        mode: '160000',
        sha: '1111111111111111111111111111111111111111',
        type: 'commit'
      },
      {
        path: '.gitmodules',
        mode: '100644',
        sha: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        type: 'blob'
      }
    ])
  })

  test('pushSignedCommits creates the ref when the branch name only resolves via a branch rename redirect', async () => {
    const {git: gitApi, repos: reposApi} = mockOctokit.rest
    // The branches API follows rename redirects and returns the renamed branch
    reposApi.getBranch.mockResolvedValue({data: {name: 'renamed-branch'}})
    gitApi.getRef.mockRejectedValue(new Error('Not Found'))
    gitApi.createRef.mockResolvedValue({})

    const helper = new GitHubHelper('github.com', 'token')
    const baseCommit = makeCommit([])
    await helper.pushSignedCommits(
      {} as GitCommandManager,
      [],
      baseCommit,
      '/repo',
      'owner/repo',
      'branch'
    )

    expect(gitApi.getRef).toHaveBeenCalledWith({
      owner: 'owner',
      repo: 'repo',
      ref: 'heads/branch'
    })
    expect(gitApi.createRef).toHaveBeenCalledWith({
      owner: 'owner',
      repo: 'repo',
      sha: baseCommit.sha,
      ref: 'refs/heads/branch'
    })
    expect(gitApi.updateRef).not.toHaveBeenCalled()
  })

  test('pushSignedCommits updates the ref when the branch exists', async () => {
    const {git: gitApi} = mockOctokit.rest
    gitApi.getRef.mockResolvedValue({data: {ref: 'refs/heads/branch'}})
    gitApi.updateRef.mockResolvedValue({})

    const helper = new GitHubHelper('github.com', 'token')
    const baseCommit = makeCommit([])
    await helper.pushSignedCommits(
      {} as GitCommandManager,
      [],
      baseCommit,
      '/repo',
      'owner/repo',
      'branch'
    )

    expect(gitApi.updateRef).toHaveBeenCalledWith({
      owner: 'owner',
      repo: 'repo',
      sha: baseCommit.sha,
      ref: 'heads/branch',
      force: true
    })
    expect(gitApi.createRef).not.toHaveBeenCalled()
  })

  test('pushSignedCommits creates a blob with the new mode for a file type change', async () => {
    const {git: gitApi} = mockOctokit.rest
    gitApi.createBlob.mockResolvedValue({
      data: {sha: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'}
    })
    gitApi.createTree.mockResolvedValue({
      data: {sha: 'dddddddddddddddddddddddddddddddddddddddd'}
    })
    gitApi.createCommit.mockResolvedValue({
      data: {
        sha: 'ffffffffffffffffffffffffffffffffffffffff',
        tree: {sha: 'dddddddddddddddddddddddddddddddddddddddd'},
        verification: {verified: true, reason: 'valid'}
      }
    })
    gitApi.getRef.mockRejectedValue(new Error('Not Found'))
    gitApi.createRef.mockResolvedValue({})
    const git = {
      showFileAtRefBase64: jest.fn().mockResolvedValue('dGFyZ2V0LnR4dA==')
    }

    const helper = new GitHubHelper('github.com', 'token')
    const commit = makeCommit([
      {
        mode: '120000',
        dstSha: '3333333333333333333333333333333333333333',
        status: 'T',
        path: 'link'
      }
    ])

    await helper.pushSignedCommits(
      git as unknown as GitCommandManager,
      [commit],
      makeCommit([]),
      '/repo',
      'owner/repo',
      'branch'
    )

    expect(git.showFileAtRefBase64).toHaveBeenCalledWith(commit.sha, 'link')
    const {tree} = gitApi.createTree.mock.calls[0][0]
    expect(tree).toEqual([
      {
        path: 'link',
        mode: '120000',
        sha: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        type: 'blob'
      }
    ])
  })

  test('pushSignedCommits fails before creating any objects when a commit has unexpected diff entries', async () => {
    const {git: gitApi} = mockOctokit.rest
    const git = {
      showFileAtRefBase64: jest.fn().mockResolvedValue('Y29udGVudA==')
    }
    const unparsedChange = `::100644 100644 100644 ${'1'.repeat(40)} ${'2'.repeat(40)} ${'3'.repeat(40)} MM\tconflicted.txt`
    const commit = makeCommit([
      {
        mode: '100644',
        dstSha: '4444444444444444444444444444444444444444',
        status: 'M',
        path: 'parsed.txt'
      }
    ])
    commit.unparsedChanges = [unparsedChange]

    const helper = new GitHubHelper('github.com', 'token')

    await expect(
      helper.pushSignedCommits(
        git as unknown as GitCommandManager,
        [commit],
        makeCommit([]),
        '/repo',
        'owner/repo',
        'branch'
      )
    ).rejects.toThrow(
      `Unable to create signed commits because local commit ${commit.sha} contains unexpected diff entries: ${unparsedChange}`
    )
    expect(gitApi.createBlob).not.toHaveBeenCalled()
    expect(gitApi.createTree).not.toHaveBeenCalled()
    expect(gitApi.createCommit).not.toHaveBeenCalled()
    expect(gitApi.createRef).not.toHaveBeenCalled()
    expect(gitApi.updateRef).not.toHaveBeenCalled()
  })

  test.each(['createBlob', 'createTree'] as const)(
    'pushSignedCommits fails when the connection drops partway through the reply to %s',
    async request => {
      const {git: gitApi} = mockOctokit.rest
      gitApi.createBlob.mockResolvedValue({
        data: {sha: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'}
      })
      gitApi.createTree.mockResolvedValue({
        data: {sha: 'dddddddddddddddddddddddddddddddddddddddd'}
      })
      gitApi.createCommit.mockResolvedValue({
        data: {
          sha: 'ffffffffffffffffffffffffffffffffffffffff',
          tree: {sha: 'dddddddddddddddddddddddddddddddddddddddd'},
          verification: {verified: true, reason: 'valid'}
        }
      })
      gitApi.getRef.mockRejectedValue(new Error('Not Found'))
      gitApi.createRef.mockResolvedValue({})
      // What Octokit returns when it can't read a reply to the end
      gitApi[request].mockResolvedValueOnce({data: ''})
      const git = {
        showFileAtRefBase64: jest.fn().mockResolvedValue('Y29udGVudA==')
      }
      // Enough changes for two trees, where the second is based on the first
      const commit = makeCommit(
        Array.from({length: 101}, (_, i) => ({
          mode: '100644',
          dstSha: '5555555555555555555555555555555555555555',
          status: 'M',
          path: `file-${i}.txt`
        }))
      )

      const helper = new GitHubHelper('github.com', 'token')

      await expect(
        helper.pushSignedCommits(
          git as unknown as GitCommandManager,
          [commit],
          makeCommit([]),
          '/repo',
          'owner/repo',
          'branch'
        )
      ).rejects.toThrow('Failed to read the reply from GitHub')
      expect(gitApi.createCommit).not.toHaveBeenCalled()
    }
  )
})
