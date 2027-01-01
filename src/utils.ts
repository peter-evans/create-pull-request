import * as core from '@actions/core'
import * as fs from 'fs'
import * as path from 'path'

export function getInputAsArray(
  name: string,
  options?: core.InputOptions
): string[] {
  return getStringAsArray(core.getInput(name, options))
}

export function getStringAsArray(str: string): string[] {
  return str
    .split(/[\n,]+/)
    .map(s => s.trim())
    .filter(x => x !== '')
}

export function stripOrgPrefixFromTeams(teams: string[]): string[] {
  return teams.map(team => {
    const slashIndex = team.lastIndexOf('/')
    if (slashIndex > 0) {
      return team.substring(slashIndex + 1)
    }
    return team
  })
}

export function getRepoPath(relativePath?: string): string {
  let githubWorkspacePath = process.env['GITHUB_WORKSPACE']
  if (!githubWorkspacePath) {
    throw new Error('GITHUB_WORKSPACE not defined')
  }
  githubWorkspacePath = path.resolve(githubWorkspacePath)
  core.debug(`githubWorkspacePath: ${githubWorkspacePath}`)

  let repoPath = githubWorkspacePath
  if (relativePath) repoPath = path.resolve(repoPath, relativePath)

  core.debug(`repoPath: ${repoPath}`)
  return repoPath
}

export function getRemoteUrl(
  protocol: string,
  hostname: string,
  repository: string
): string {
  return protocol == 'HTTPS'
    ? `https://${hostname}/${repository}`
    : `git@${hostname}:${repository}.git`
}

// Matches an exact hostname, or a suffix that starts with a dot.
// Matching more than that would change the route for runners that use the proxy today.
export function isProxyBypassed(hostname: string, noProxy = ''): boolean {
  return noProxy
    .split(',')
    .some(
      entry =>
        entry === hostname ||
        (entry.startsWith('.') && hostname.endsWith(entry.slice(1)))
    )
}

export function secondsSinceEpoch(): number {
  const now = new Date()
  return Math.round(now.getTime() / 1000)
}

export function randomString(): string {
  return Math.random().toString(36).substr(2, 7)
}

interface DisplayNameEmail {
  name: string
  email: string
}

export function parseDisplayNameEmail(
  displayNameEmail: string
): DisplayNameEmail {
  // Parse the name and email address from a string in the following format
  // Display Name <email@address.com>
  const pattern = /^([^<]+)\s*<([^>]+)>$/i

  // Check we have a match
  const match = displayNameEmail.match(pattern)
  if (!match) {
    throw new Error(
      `The format of '${displayNameEmail}' is not a valid email address with display name`
    )
  }

  // Check that name and email are not just whitespace
  const name = match[1].trim()
  const email = match[2].trim()
  if (!name || !email) {
    throw new Error(
      `The format of '${displayNameEmail}' is not a valid email address with display name`
    )
  }

  return {
    name: name,
    email: email
  }
}

// Puts a space inside '::' and '##[', so that the runner never takes the text for a workflow command.
// Use it for anything in the log that comes from somewhere else, such as file names.
export function escapeCommands(text: string): string {
  return text.replace(/:(?=:)|##(?=\[)/g, '$& ')
}

// Breaks only the workflow commands that set outputs, state or the environment, add a problem matcher,
// or turn commands off.
// Git hooks can use the others, such as '::error::' and '::add-mask::'. The space goes before the last
// letter of the name, because the rest of it could already be in the log.
export function escapeUnsafeCommands(text: string): string {
  return text.replace(
    /(?:::|##\[)(?:set-outpu(?=t)|save-stat(?=e)|set-en(?=v)|add-pat(?=h)|add-matche(?=r)|stop-command(?=s))/gi,
    '$& '
  )
}

export function fileExistsSync(path: string): boolean {
  if (!path) {
    throw new Error("Arg 'path' must not be empty")
  }

  let stats: fs.Stats
  try {
    stats = fs.statSync(path)
  } catch (error) {
    if (hasErrorCode(error) && error.code === 'ENOENT') {
      return false
    }

    throw new Error(
      `Encountered an error when checking whether path '${path}' exists: ${getErrorMessage(
        error
      )}`
    )
  }

  if (!stats.isDirectory()) {
    return true
  }

  return false
}

export function readFile(path: string): string {
  return fs.readFileSync(path, 'utf-8')
}

/* eslint-disable  @typescript-eslint/no-explicit-any */
function hasErrorCode(error: any): error is {code: string} {
  return typeof (error && error.code) === 'string'
}

// Octokit gives no message when it can't connect to any of a host's addresses.
// The reason for each address is in the AggregateError that caused the failure.
function isBlankConnectionError(
  error: any
): error is {request: {url: string}; cause?: any} {
  return error?.message === '' && !!error.request && !error.response
}

export function getErrorMessage(error: unknown): string {
  if (isBlankConnectionError(error)) {
    const reasons = error.cause?.cause?.errors?.map(e => e.message).join(', ')
    const message = `Failed to connect to ${error.request.url}`
    return reasons ? `${message}: ${reasons}` : message
  }
  if (error instanceof Error) return error.message
  return String(error)
}

export const isSelfHosted = (): boolean =>
  process.env['RUNNER_ENVIRONMENT'] !== 'github-hosted' &&
  (process.env['AGENT_ISSELFHOSTED'] === '1' ||
    process.env['AGENT_ISSELFHOSTED'] === undefined)

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  shouldRetry: (error: unknown) => boolean,
  maxRetries = 2,
  delayMs = 1000
): Promise<T> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (e) {
      if (attempt < maxRetries && shouldRetry(e)) {
        const delay = delayMs * Math.pow(2, attempt)
        core.info(
          `Request failed (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delay}ms...`
        )
        await new Promise(resolve => setTimeout(resolve, delay))
      } else {
        throw e
      }
    }
  }
  throw new Error('Unexpected: retry loop exited without return or throw')
}
