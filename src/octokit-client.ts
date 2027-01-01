import * as core from '@actions/core'
import {Octokit as OctokitCore} from '@octokit/core'
import {paginateRest} from '@octokit/plugin-paginate-rest'
import {restEndpointMethods} from '@octokit/plugin-rest-endpoint-methods'
import {retry} from '@octokit/plugin-retry'
import {throttling} from '@octokit/plugin-throttling'
import {Agent, Pool, ProxyAgent, fetch as undiciFetch} from 'undici'
import * as utils from './utils'
export {RestEndpointMethodTypes} from '@octokit/plugin-rest-endpoint-methods'
// eslint-disable-next-line import/no-unresolved
export {OctokitOptions} from '@octokit/core/dist-types/types'

export const Octokit = OctokitCore.plugin(
  paginateRest,
  restEndpointMethods,
  retry,
  throttling,
  autoProxyAgent
)

export const throttleOptions = {
  onRateLimit: (retryAfter, options, _, retryCount) => {
    core.debug(`Hit rate limit for request ${options.method} ${options.url}`)
    // Retries twice for a total of three attempts
    if (retryCount < 2) {
      core.debug(`Retrying after ${retryAfter} seconds!`)
      return true
    }
  },
  onSecondaryRateLimit: (retryAfter, options) => {
    core.warning(
      `Hit secondary rate limit for request ${options.method} ${options.url}`
    )
    core.warning(`Requests may be retried after ${retryAfter} seconds.`)
  }
}

export const retryOptions = {
  // 429 is handled by the throttling plugin, so we exclude it from retry
  doNotRetry: [400, 401, 403, 404, 410, 422, 429, 451]
}

// If a proxy hangs up without answering, undici 6 takes it for a lost connection, and retries without stopping.
// Any other error fails the request, so that Octokit can retry it as usual. undici 7 does this itself.
class ProxyPool extends Pool {
  connect(options) {
    return super.connect(options).catch(error => {
      if (error.code !== 'UND_ERR_SOCKET') throw error
      throw new Error('The proxy closed the connection without answering')
    })
  }
}

// Uses the proxy, unless no_proxy covers the host
class NoProxyAgent extends ProxyAgent {
  private direct = new Agent()
  private noProxy = process.env.no_proxy || process.env.NO_PROXY

  dispatch(options, handler) {
    const {hostname} = new URL(options.origin)
    return utils.isProxyBypassed(hostname, this.noProxy)
      ? this.direct.dispatch(options, handler)
      : super.dispatch(options, handler)
  }
}

// Octokit plugin to support the standard environment variables http_proxy, https_proxy and no_proxy
function autoProxyAgent(octokit: OctokitCore) {
  const proxy =
    process.env.https_proxy ||
    process.env.http_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY
  if (!proxy) return
  const dispatcher = new NoProxyAgent({
    uri: proxy,
    clientFactory: (origin, options) => new ProxyPool(origin, options)
  })
  octokit.hook.before('request', options => {
    options.request.fetch = (url, opts) =>
      undiciFetch(url, {...opts, dispatcher})
  })
}
