import {patchCoordinates} from '@mattbusel/throng-review/coordinates'
import {execFile} from 'child_process'
import {promisify} from 'util'

type Range = [number, number]

function append(ranges: Range[], line: number): void {
  const previous = ranges[ranges.length - 1]
  if (previous && previous[1] + 1 === line) {
    previous[1] = line
  } else {
    ranges.push([line, line])
  }
}

export async function getLineRanges(
  cwd: string,
  base: string,
  head: string
): Promise<string | undefined> {
  try {
    // Capture locally without sending raw patch content to the action log.
    const {stdout} = await promisify(execFile)(
      'git',
      [
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--no-renames',
        '--numstat',
        '-z',
        '--unified=0',
        `${base}...${head}`,
        '--'
      ],
      {cwd, maxBuffer: 1024 * 1024, timeout: 15000}
    )
    if (!stdout) return '[]'

    // NUL-delimited numstat paths are unquoted, even for tabs and newlines.
    const [stats, body] = stdout.split('\0\0')
    const files = stats.split('\0')
    const patches = body?.split(/^diff --git /m).slice(1)
    if (!patches || patches.length !== files.length) return undefined

    const changes: {path: string; added: Range[]; removed: Range[]}[] = []
    for (const [index, entry] of files.entries()) {
      const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(entry)
      if (!match) return undefined
      const [, additions, deletions, path] = match
      if (additions === '-') continue

      const added: Range[] = []
      const removed: Range[] = []
      let newCount = 0
      let oldCount = 0
      for (const row of patchCoordinates(patches[index])) {
        if (row.type === 'added') {
          append(added, row.newLine)
          newCount++
        } else if (row.type === 'removed') {
          append(removed, row.oldLine)
          oldCount++
        }
      }
      if (newCount !== Number(additions) || oldCount !== Number(deletions))
        return undefined
      if (newCount || oldCount) changes.push({path, added, removed})
    }
    const json = JSON.stringify(changes)
    return Buffer.byteLength(json) <= 64 * 1024 ? json : undefined
  } catch {
    // Git diagnostics may include sensitive paths. This output is best effort.
    return undefined
  }
}
