import {execFile} from 'child_process'
import {once} from 'events'
import * as net from 'net'
import {promisify} from 'util'

// Jest can't load Octokit, which only has ES modules, so the request is made in its own process.
// It's retried once instead of three times, to save 13 seconds.
const script = `
  const {Octokit, throttleOptions} = require('../lib/octokit-client')
  new Octokit({request: {retries: 1}, throttle: throttleOptions})
    .request('GET /')
    .catch(error => console.log(error.message))
`

describe('octokit-client unit tests', () => {
  test('a request fails instead of hanging if the proxy closes the connection without answering', async () => {
    const proxy = net.createServer(socket =>
      socket.once('data', () => socket.end())
    )
    await once(proxy.listen(0, '127.0.0.1'), 'listening')
    const {port} = proxy.address() as net.AddressInfo

    try {
      const {stdout} = await promisify(execFile)(
        process.execPath,
        ['-e', script],
        {
          cwd: __dirname,
          env: {https_proxy: `http://127.0.0.1:${port}`},
          signal: AbortSignal.timeout(20000)
        }
      )
      expect(stdout).toContain(
        'The proxy closed the connection without answering'
      )
    } finally {
      proxy.close()
    }
  }, 30000)
})
