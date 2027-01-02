import * as path from 'path'
import * as utils from '../lib/utils'

const originalGitHubWorkspace = process.env['GITHUB_WORKSPACE']

describe('utils tests', () => {
  beforeAll(() => {
    // GitHub workspace
    process.env['GITHUB_WORKSPACE'] = __dirname
  })

  afterAll(() => {
    // Restore GitHub workspace
    delete process.env['GITHUB_WORKSPACE']
    if (originalGitHubWorkspace) {
      process.env['GITHUB_WORKSPACE'] = originalGitHubWorkspace
    }
  })

  test('getStringAsArray splits string input by newlines and commas', async () => {
    const array = utils.getStringAsArray('1, 2, 3\n4, 5, 6')
    expect(array.length).toEqual(6)

    const array2 = utils.getStringAsArray('')
    expect(array2.length).toEqual(0)
  })

  test('stripOrgPrefixFromTeams strips org prefixes correctly', async () => {
    const array = utils.stripOrgPrefixFromTeams([
      'org/team1',
      'org/team2',
      'team3'
    ])
    expect(array.length).toEqual(3)
    expect(array[0]).toEqual('team1')
    expect(array[1]).toEqual('team2')
    expect(array[2]).toEqual('team3')
  })

  test('getRepoPath successfully returns the path to the repository', async () => {
    expect(utils.getRepoPath()).toEqual(process.env['GITHUB_WORKSPACE'])
    expect(utils.getRepoPath('foo')).toEqual(
      path.resolve(process.env['GITHUB_WORKSPACE'] || '', 'foo')
    )
  })

  test('getRemoteUrl successfully returns remote URLs', async () => {
    const url1 = utils.getRemoteUrl(
      'HTTPS',
      'github.com',
      'peter-evans/create-pull-request'
    )
    expect(url1).toEqual('https://github.com/peter-evans/create-pull-request')

    const url2 = utils.getRemoteUrl(
      'SSH',
      'github.com',
      'peter-evans/create-pull-request'
    )
    expect(url2).toEqual('git@github.com:peter-evans/create-pull-request.git')

    const url3 = utils.getRemoteUrl(
      'HTTPS',
      'mygithubserver.com',
      'peter-evans/create-pull-request'
    )
    expect(url3).toEqual(
      'https://mygithubserver.com/peter-evans/create-pull-request'
    )
  })

  test.each([
    ['api.github.com', true],
    ['localhost,api.github.com', true],
    ['.github.com', true],
    ['.api.github.com', true],
    ['github.com', false],
    ['*', false],
    ['*.github.com', false],
    ['api.github.com:443', false],
    ['localhost, api.github.com', false],
    ['API.GitHub.com', false],
    ['', false],
    [undefined, false]
  ])('isProxyBypassed with no_proxy %p returns %p', (noProxy, expected) => {
    expect(utils.isProxyBypassed('api.github.com', noProxy)).toEqual(expected)
  })

  test('secondsSinceEpoch returns the number of seconds since the Epoch', async () => {
    const seconds = `${utils.secondsSinceEpoch()}`
    expect(seconds.length).toEqual(10)
  })

  test('randomString returns strings of length 7', async () => {
    for (let i = 0; i < 1000; i++) {
      expect(utils.randomString().length).toEqual(7)
    }
  })

  test('parseDisplayNameEmail successfully parses display name email formats', async () => {
    const parsed1 = utils.parseDisplayNameEmail('abc def <abc@def.com>')
    expect(parsed1.name).toEqual('abc def')
    expect(parsed1.email).toEqual('abc@def.com')

    const parsed2 = utils.parseDisplayNameEmail(
      'github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>'
    )
    expect(parsed2.name).toEqual('github-actions[bot]')
    expect(parsed2.email).toEqual(
      '41898282+github-actions[bot]@users.noreply.github.com'
    )
  })

  test('parseDisplayNameEmail fails to parse display name email formats', async () => {
    const displayNameEmail1 = 'abc@def.com'
    try {
      utils.parseDisplayNameEmail(displayNameEmail1)
      // Fail the test if an error wasn't thrown
      expect(true).toEqual(false)
    } catch (e: any) {
      expect(e.message).toEqual(
        `The format of '${displayNameEmail1}' is not a valid email address with display name`
      )
    }

    const displayNameEmail2 = ' < >'
    try {
      utils.parseDisplayNameEmail(displayNameEmail2)
      // Fail the test if an error wasn't thrown
      expect(true).toEqual(false)
    } catch (e: any) {
      expect(e.message).toEqual(
        `The format of '${displayNameEmail2}' is not a valid email address with display name`
      )
    }
  })

  test('escapeCommands puts a space inside the start of a workflow command', async () => {
    expect(utils.escapeCommands('::warning::text')).toEqual(': :warning: :text')
    expect(utils.escapeCommands('a\r:::b')).toEqual('a\r: : :b')
    expect(utils.escapeCommands('a ##[b]c')).toEqual('a ## [b]c')
    expect(utils.escapeCommands('###[b]')).toEqual('### [b]')
  })

  test('escapeCommands does not change any other text', async () => {
    const text = 'main: 1 file, #2 [ok] # [x]'
    expect(utils.escapeCommands(text)).toEqual(text)
  })

  test('escapeUnsafeCommands breaks the unsafe commands', async () => {
    expect(
      utils.escapeUnsafeCommands(
        '::set-output name=a::b ##[save-state name=a]b ::SET-ENV name=a::b ::add-path::a ::add-matcher::a ##[stop-commands]a'
      )
    ).toEqual(
      '::set-outpu t name=a::b ##[save-stat e name=a]b ::SET-EN V name=a::b ::add-pat h::a ::add-matche r::a ##[stop-command s]a'
    )
  })

  test('escapeUnsafeCommands does not change any other text', async () => {
    const text =
      '::add-mask::a ::error file=a::b ##[group]a ::endgroup:: a::b ##[a] set-output'
    expect(utils.escapeUnsafeCommands(text)).toEqual(text)
  })
})

describe('getErrorMessage', () => {
  const url = 'https://ghe.example.com/api/v3/repos/octo/demo/pulls'

  // Makes an error with the same properties as Octokit's RequestError
  const makeRequestError = (message: string, properties = {}) =>
    Object.assign(new Error(message), {request: {url}, ...properties})

  test('gives the URL and the reason for each address when a connection fails', async () => {
    const errors = [
      new Error('connect ECONNREFUSED ::1:443'),
      new Error('connect ECONNREFUSED 127.0.0.1:443')
    ]
    const error = makeRequestError('', {cause: {cause: {errors}}})
    expect(utils.getErrorMessage(error)).toEqual(
      `Failed to connect to ${url}: connect ECONNREFUSED ::1:443, connect ECONNREFUSED 127.0.0.1:443`
    )
  })

  test('gives only the URL when a connection fails without any reasons', async () => {
    const error = makeRequestError('')
    expect(utils.getErrorMessage(error)).toEqual(`Failed to connect to ${url}`)
  })

  test('does not change the message when a connection fails with one', async () => {
    const message = 'connect ECONNREFUSED 127.0.0.1:443'
    const error = makeRequestError(message)
    expect(utils.getErrorMessage(error)).toEqual(message)
  })

  test('does not report an empty error response as a failed connection', async () => {
    const error = makeRequestError('', {response: {status: 502}})
    expect(utils.getErrorMessage(error)).toEqual('')
  })
})

describe('retryWithBackoff', () => {
  const makeConsistencyError = () => {
    const error = new Error(
      'Validation Failed: "Could not resolve to a node with the global id of \'PR_abc123\'."'
    )
    ;(error as any).status = 422
    return error
  }

  const shouldRetry = (e: unknown): boolean =>
    e instanceof Error &&
    (e as any).status === 422 &&
    e.message.includes('Could not resolve to a node')

  test('succeeds on first attempt without retrying', async () => {
    const fn = jest.fn().mockResolvedValue('success')
    const result = await utils.retryWithBackoff(fn, shouldRetry, 2, 1)
    expect(result).toBe('success')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  test('retries on eventual consistency 422 and succeeds', async () => {
    const fn = jest
      .fn()
      .mockRejectedValueOnce(makeConsistencyError())
      .mockResolvedValue('success')
    const result = await utils.retryWithBackoff(fn, shouldRetry, 2, 1)
    expect(result).toBe('success')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  test('exhausts retries on persistent 422 and throws', async () => {
    const fn = jest.fn().mockRejectedValue(makeConsistencyError())
    await expect(utils.retryWithBackoff(fn, shouldRetry, 2, 1)).rejects.toThrow(
      'Could not resolve to a node'
    )
    expect(fn).toHaveBeenCalledTimes(3) // 1 initial + 2 retries
  })

  test('does not retry on non-422 errors', async () => {
    const error = new Error('Forbidden')
    ;(error as any).status = 403
    const fn = jest.fn().mockRejectedValue(error)
    await expect(utils.retryWithBackoff(fn, shouldRetry, 2, 1)).rejects.toThrow(
      'Forbidden'
    )
    expect(fn).toHaveBeenCalledTimes(1)
  })

  test('does not retry on 422 without the consistency error message', async () => {
    const error = new Error('Validation Failed: invalid label')
    ;(error as any).status = 422
    const fn = jest.fn().mockRejectedValue(error)
    await expect(utils.retryWithBackoff(fn, shouldRetry, 2, 1)).rejects.toThrow(
      'Validation Failed: invalid label'
    )
    expect(fn).toHaveBeenCalledTimes(1)
  })

  test('does not retry on plain Error objects', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('Something broke'))
    await expect(utils.retryWithBackoff(fn, shouldRetry, 2, 1)).rejects.toThrow(
      'Something broke'
    )
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
