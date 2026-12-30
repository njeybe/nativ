import http from 'node:http'

export type SlowRequest = {
  url: string
  method: string
  headers: Record<string, string>
  body: string | undefined
  signal: AbortSignal
}

export type SlowReply = { ok: boolean; status: number; raw: unknown }

const REDIRECTS = [301, 302, 303, 307, 308]

/**
 * Like fetch, but node:http sets no 300-second wait for headers: only the signal ends a silent Core.
 * A redirect fails as fetch with redirect 'error' does, and a refused connection keeps its cause.
 */
export function slowRequest(input: SlowRequest): Promise<SlowReply> {
  return new Promise((resolve, reject) => {
    const { signal } = input
    if (signal.aborted) return reject(signal.reason)
    const req = http.request(input.url, { method: input.method, headers: input.headers }, (res) => {
      const status = res.statusCode!
      if (REDIRECTS.includes(status) && res.headers.location !== undefined) {
        res.resume()
        return reject(new TypeError('fetch failed'))
      }
      readReply(res, status).then(resolve, reject)
    })
    req.on('error', (err) => reject(new TypeError('fetch failed', { cause: err })))
    signal.addEventListener('abort', () => {
      reject(signal.reason)
      req.destroy()
    }, { once: true })
    req.end(input.body)
  })
}

async function readReply(res: http.IncomingMessage, status: number): Promise<SlowReply> {
  const chunks: Buffer[] = []
  for await (const chunk of res) chunks.push(chunk)
  return { ok: status >= 200 && status <= 299, status, raw: parseJson(Buffer.concat(chunks).toString('utf8')) }
}

// A body that is not JSON reads as null; the caller decides what that means.
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
