import * as core from '@actions/core'
import {createPullRequest, Inputs} from '../lib/create-pull-request'
import {GitCommandManager} from '../lib/git-command-manager'

jest.mock('@actions/core')
jest.mock('../lib/git-command-manager')
jest.mock('../lib/github-helper', () => ({GitHubHelper: jest.fn()}))

describe('createPullRequest', () => {
  it('sets every output before it uses Git', async () => {
    process.env['GITHUB_WORKSPACE'] = __dirname
    let outputs: unknown[] = []
    jest.mocked(GitCommandManager.create).mockImplementation(async () => {
      outputs = [...jest.mocked(core.setOutput).mock.calls]
      throw new Error('stop')
    })

    await createPullRequest({} as Inputs).catch(() => {})

    expect(outputs).toEqual([
      ['pull-request-branch', ''],
      ['pull-request-operation', ''],
      ['pull-request-head-sha', ''],
      ['pull-request-number', ''],
      ['pull-request-url', ''],
      ['pull-request-commits-verified', '']
    ])
  })
})
