/**
 * Signs people in to this app with Eltam: a username and a 6-digit PIN, checked by the hub.
 *
 * Call `handle` before anything else for every request, static files included. Everything about
 * signing in is in this file, so the rest of the app only needs to know who the person is.
 *
 * Copied from the eltam-login skill. Needs Node 20 or later and nothing else.
 */
import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { loginCss, loginFont, loginJs } from './eltam-login'

export interface Person {
  /** Never changes and is never reused, so this is what to store with someone's data. */
  id: string
  username: string
  name: string
}

export interface EltamOptions {
  /** ELTAM_URL and ELTAM_APP_KEY, from the app's Connect page in Eltam. */
  url: string | undefined
  key: string | undefined
  /** Shown on the login page. */
  appName: string
  /** The login page's backdrop, to match the app. */
  background?: 'sand' | 'clay' | 'sage' | 'ocean' | 'plum' | 'charcoal'
  /** The app's own icon as SVG markup, 24px. The first letter of the name is used without it. */
  icon?: string
  /** Paths anyone may open. Keep this to health checks, icons and the web app manifest. */
  isPublic?: (path: string) => boolean
  /** The shape this app's front end expects errors in. */
  errorBody?: (status: number, message: string) => unknown
  log?: (message: string, error?: unknown) => void
  now?: () => number
}

/** The person, 'public' for a path anyone may open, or null if the request has been answered already. */
export type Outcome = Person | 'public' | null

const LOGIN = '/eltam/sign-in' // the same in every app, so one Cloudflare rate limit covers them all
const SIGN_OUT = '/eltam/sign-out'
const SESSION = '__Host-session'
const NAME = '__Host-eltam-name' // remembers the username in this browser
const TRIES = '__Host-eltam-tries' // this browser's own wrong PINs, so they are not reported as someone else's
const RECHECK = 60_000 // how long an answer about a session is relied on
const GRACE = 15 * 60_000 // how long someone already signed in can carry on while Eltam is down
const DAY = 86_400

class Down extends Error {}

interface SignInAnswer {
  result: 'ok' | 'wrong' | 'locked' | 'no_access'
  message?: string
  attempts_left?: number
  session?: string
  user?: Person
  wrong_before?: number
}

export function createEltam(options: EltamOptions) {
  const { url, key } = options
  // Without these nobody could be checked, so the app must not start.
  if (!url || !/^https?:\/\//.test(url) || !key?.startsWith('elt_')) {
    throw new Error('Set ELTAM_URL and ELTAM_APP_KEY from the app’s Connect page in Eltam')
  }
  const base = url.replace(/\/+$/, '')
  const now = options.now ?? Date.now
  const log = options.log ?? ((message, error) => console.error(message, error ?? ''))
  const errorBody = options.errorBody ?? ((_status, message) => ({ error: message }))

  const known = new Map<string, { person: Person; at: number }>()
  const asking = new Map<string, Promise<Person | null>>()
  let downAt = -Infinity

  /** Calls the hub. Throws Down if it did not answer, as opposed to refusing this app's key. */
  async function ask<T>(path: string, body: unknown, timeout: number): Promise<T> {
    let response: Response
    try {
      response = await fetch(base + path, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
        redirect: 'error',
      })
    } catch (error) {
      throw new Down(`Eltam did not answer: ${String(error)}`)
    }
    if (response.status >= 500) throw new Down(`Eltam answered ${response.status}`)
    if (response.status !== 200) throw new Error(`Eltam refused this app (${response.status}). Check ELTAM_APP_KEY`)
    return (await response.json()) as T
  }

  /** Finds who a session belongs to, asking the hub at most once a minute for each. */
  async function personFor(token: string | undefined): Promise<Person | null> {
    if (!token) return null
    const id = createHash('sha256').update(token).digest('base64')
    const last = known.get(id)
    const age = last ? now() - last.at : Infinity
    if (last && (age < RECHECK || (age < GRACE && now() - downAt < 10_000))) return last.person
    // A page loads many things at once. They share one question.
    let answer = asking.get(id)
    if (!answer) {
      answer = (async () => {
        const reply = await ask<{ active: boolean; user?: Person }>('/v1/session', { session: token }, 3000)
        if (!reply.active || !reply.user) {
          known.delete(id)
          return null
        }
        for (const [other, seen] of known) if (now() - seen.at > GRACE) known.delete(other)
        known.set(id, { person: reply.user, at: now() })
        return reply.user
      })().finally(() => asking.delete(id))
      asking.set(id, answer)
    }
    try {
      return await answer
    } catch (error) {
      if (!(error instanceof Down) || !last || age >= GRACE) throw error
      downAt = now() // so that every page is not kept waiting
      return last.person
    }
  }

  function send(res: ServerResponse, status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) {
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...headers })
    res.end(body)
  }

  function refuse(req: IncomingMessage, res: ServerResponse, status: number, message: string) {
    if (wantsPage(req)) send(res, status, 'text/plain; charset=utf-8', message)
    else send(res, status, 'application/json; charset=utf-8', JSON.stringify(errorBody(status, message)))
  }

  function showLogin(req: IncomingMessage, res: ServerResponse, status: number, view: { username?: string; next?: string; error?: string; others?: number }) {
    const username = view.username || decode(cookies(req)[NAME])
    send(res, status, 'text/html; charset=utf-8', loginPage(options, { ...view, username, next: localPath(view.next) }), {
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    })
  }

  /** Takes the login form, or the same two fields as JSON from a sign-in box inside the app. */
  async function signIn(req: IncomingMessage, res: ServerResponse) {
    const isJson = (req.headers['content-type'] ?? '').startsWith('application/json')
    const form = await readBody(req, isJson)
    if (!form) return refuse(req, res, 400, 'That request could not be read.')
    const username = (form.username ?? '').trim()
    const answer = (status: number, body: { result: string; message: string; attempts_left?: number }) =>
      isJson
        ? send(res, status, 'application/json; charset=utf-8', JSON.stringify(body))
        : showLogin(req, res, status, { username, next: form.next, error: body.message })

    // Slips, not guesses, so they use no attempt.
    if (!username) return answer(422, { result: 'incomplete', message: 'Enter your username.' })
    if (!/^[0-9]{6}$/.test(form.pin ?? '')) return answer(422, { result: 'incomplete', message: 'Enter all 6 digits.' })

    let found: SignInAnswer
    try {
      found = await ask<SignInAnswer>('/v1/sign-in', { username, pin: form.pin, user_agent: req.headers['user-agent'] ?? '' }, 12_000)
    } catch (error) {
      log('Could not sign someone in with Eltam', error)
      return answer(503, { result: 'unavailable', message: 'Sign-in isn’t available right now. No attempt was used. Try again shortly.' })
    }
    const mine = ownTries(req, username)
    if (found.result !== 'ok' || !found.session || !found.user) {
      if (found.result === 'wrong') setCookies(res, cookie(TRIES, `${mine + 1}.${encodeURIComponent(username.toLowerCase())}`, 3600))
      // Eltam's own words, unchanged: they are the same whether or not the username is real.
      return answer(422, { result: found.result, message: found.message ?? '', ...(found.attempts_left && { attempts_left: found.attempts_left }) })
    }
    setCookies(res,
      cookie(SESSION, found.session, 30 * DAY), // Eltam ends the session sooner than this if it should
      cookie(NAME, encodeURIComponent(found.user.username), 365 * DAY),
      cookie(TRIES, '', 0))
    const others = Math.max(0, (found.wrong_before ?? 0) - mine)
    if (isJson) {
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ result: 'ok', user: found.user, wrong_from_elsewhere: others }))
    }
    if (others) return showLogin(req, res, 200, { next: form.next, others })
    res.writeHead(303, { Location: localPath(form.next) }).end()
  }

  async function signOut(req: IncomingMessage, res: ServerResponse) {
    const token = cookies(req)[SESSION]
    if (token) {
      known.delete(createHash('sha256').update(token).digest('base64'))
      await ask('/v1/sign-out', { session: token }, 3000).catch((error: unknown) => log('Could not end a session in Eltam', error))
    }
    setCookies(res, cookie(SESSION, '', 0))
    res.setHeader('Clear-Site-Data', '"cache"')
    if (wantsPage(req)) res.writeHead(303, { Location: LOGIN }).end()
    else res.writeHead(204).end()
  }

  async function own(req: IncomingMessage, res: ServerResponse, path: string, query: string) {
    const get = req.method === 'GET' || req.method === 'HEAD'
    if (path === LOGIN && get) return showLogin(req, res, 200, { next: new URLSearchParams(query).get('next') ?? '' })
    if (path === LOGIN && req.method === 'POST') return signIn(req, res)
    if (path === SIGN_OUT && req.method === 'POST') return signOut(req, res)
    if (path === '/eltam/login.css' && get) return send(res, 200, 'text/css; charset=utf-8', loginCss)
    if (path === '/eltam/login.js' && get) return send(res, 200, 'text/javascript; charset=utf-8', loginJs)
    if (path === '/eltam/nunito.woff2' && get) return send(res, 200, 'font/woff2', Buffer.from(loginFont, 'base64'))
    refuse(req, res, 404, 'Not found')
  }

  return {
    async handle(req: IncomingMessage, res: ServerResponse): Promise<Outcome> {
      try {
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('X-Frame-Options', 'DENY')
        res.setHeader('Referrer-Policy', 'same-origin')
        const [path = '/', query = ''] = (req.url ?? '/').split(/\?(.*)/s)
        if (!fromThisApp(req)) {
          refuse(req, res, 403, 'This request did not come from this app.')
          return null
        }
        if (options.isPublic?.(path) && !path.includes('..') && !path.includes('%')) return 'public'
        keepPrivate(res)
        if (path.startsWith('/eltam/')) {
          await own(req, res, path, query)
          return null
        }
        let person: Person | null
        try {
          person = await personFor(cookies(req)[SESSION])
        } catch (error) {
          log('Could not check a session with Eltam', error)
          refuse(req, res, 503, 'Eltam can’t be reached, so nobody can be let in. Try again shortly.')
          return null
        }
        if (person) return person
        if (wantsPage(req) && req.method === 'GET') {
          res.writeHead(303, { Location: `${LOGIN}?next=${encodeURIComponent(req.url ?? '/')}` }).end()
        } else {
          refuse(req, res, 401, 'Sign in first.')
        }
        return null
      } catch (error) {
        log('Sign-in failed', error)
        if (!res.headersSent) refuse(req, res, 500, 'Something went wrong.')
        else res.destroy()
        return null
      }
    },

    /** For WebSockets: call it from the server's 'upgrade' event, and stop if it returns null. */
    async handleUpgrade(req: IncomingMessage, socket: Duplex): Promise<Person | null> {
      const person = fromThisApp(req) ? await personFor(cookies(req)[SESSION]).catch(() => null) : null
      if (!person) socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return person
    },
  }
}

export type Eltam = ReturnType<typeof createEltam>

/**
 * Refuses changes and sockets sent from anywhere else. Other apps on the same domain count as the
 * same site to a browser, so the cookie's SameSite setting does not stop them.
 */
function fromThisApp(req: IncomingMessage): boolean {
  const reads = ['GET', 'HEAD', 'OPTIONS'].includes(req.method ?? '')
  if (reads && req.headers.upgrade?.toLowerCase() !== 'websocket') return true
  const host = req.headers.host ?? ''
  const { origin } = req.headers
  return host !== '' && (origin === `https://${host}` || (/^localhost(:\d+)?$/.test(host) && origin === `http://${host}`))
}

/** Someone opening a page, rather than the app's own code fetching something. */
function wantsPage(req: IncomingMessage): boolean {
  return (req.headers.accept ?? '').includes('text/html')
}

/**
 * Stops Cloudflare keeping copies of private files, which it does by file extension unless told not to.
 * Whatever caching the app asks for is limited to the person's own browser.
 */
function keepPrivate(res: ServerResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const limit = (value: unknown) => {
    const parts = String(value).split(',').map((p) => p.trim()).filter((p) => p && !/^(public|private|s-maxage=.*)$/i.test(p))
    return ['private', ...parts].join(', ')
  }
  const writeHead = res.writeHead
  res.writeHead = function (this: ServerResponse, ...args: unknown[]) {
    const last = args.at(-1)
    if (Array.isArray(last)) {
      // [name, value, name, value] or [[name, value], ...]
      for (let i = 0; i < last.length; i += 1) {
        const pair = last[i] as unknown
        if (Array.isArray(pair)) {
          if (String(pair[0]).toLowerCase() === 'cache-control') pair[1] = limit(pair[1])
        } else if (i % 2 === 0 && String(pair).toLowerCase() === 'cache-control') last[i + 1] = limit(last[i + 1])
      }
    } else if (last && typeof last === 'object') {
      const headers = last as Record<string, unknown>
      for (const name of Object.keys(headers)) if (name.toLowerCase() === 'cache-control') headers[name] = limit(headers[name])
    }
    res.setHeader('Cache-Control', limit(res.getHeader('Cache-Control') ?? 'no-store'))
    return writeHead.apply(this, args as Parameters<typeof writeHead>)
  } as typeof res.writeHead
}

function cookies(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries((req.headers.cookie ?? '').split(';').flatMap((part) => {
    const at = part.indexOf('=')
    return at < 0 ? [] : [[part.slice(0, at).trim(), part.slice(at + 1).trim()]]
  }))
}

function cookie(name: string, value: string, seconds: number) {
  return `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`
}

function setCookies(res: ServerResponse, ...list: string[]) {
  const before = res.getHeader('Set-Cookie')
  res.setHeader('Set-Cookie', [...(Array.isArray(before) ? before : []), ...list])
}

function decode(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? '')
  } catch {
    return ''
  }
}

/** How many wrong PINs this browser entered for this username since it last got one right. */
function ownTries(req: IncomingMessage, username: string): number {
  const [, count, name] = /^([0-9])\.(.*)$/.exec(cookies(req)[TRIES] ?? '') ?? []
  return count && name === encodeURIComponent(username.toLowerCase()) ? Number(count) : 0
}

/** Only allows returning to a page of this app. */
function localPath(next: string | undefined): string {
  if (!next || !/^\/(?![/\\])/.test(next) || /[\\\x00-\x1f]/.test(next) || next.startsWith('/eltam/')) return '/'
  return next
}

async function readBody(req: IncomingMessage, isJson: boolean): Promise<{ username?: string; pin?: string; next?: string } | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 4096) return null
    chunks.push(chunk as Buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!isJson) return Object.fromEntries(new URLSearchParams(text))
  try {
    const body: unknown = JSON.parse(text)
    if (!body || typeof body !== 'object') return null
    return Object.fromEntries(Object.entries(body).filter(([, value]) => typeof value === 'string'))
  } catch {
    return null
  }
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function loginPage(o: EltamOptions, v: { username: string; next: string; error?: string; others?: number }): string {
  const name = escape(o.appName)
  const notice = `<p class="notice" role="status">${v.others === 1 ? '1 wrong PIN was' : `${v.others} wrong PINs were`} entered from somewhere else before you signed in. If that wasn’t you, change your username or PIN in Eltam.</p>
<a class="button" href="${escape(v.next)}">Continue</a>`
  const form = `<form method="post" action="${LOGIN}">
<input type="hidden" name="next" value="${escape(v.next)}">
<div><label for="username">Username</label><input class="field" id="username" name="username" value="${escape(v.username)}" autocomplete="username" autocapitalize="none" spellcheck="false" required></div>
<div><label for="pin">PIN</label><div class="pin"><input class="field" id="pin" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password" required${v.username ? ' autofocus' : ''}>
<button type="button" class="show" id="show" aria-label="Show PIN" aria-pressed="false" hidden></button></div></div>
<p class="error" role="alert">${escape(v.error ?? '')}</p>
<button class="button">Sign in</button>
</form>`
  return `<!DOCTYPE html>
<html lang="en" data-background="${o.background ?? 'sand'}">
<head>
<meta charset="utf-8">
<title>Sign in to ${name}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/eltam/login.css">
<script src="/eltam/login.js" defer></script>
</head>
<body>
<div class="backdrop"></div>
<main class="panel">
<div class="brand"><span class="tile" aria-hidden="true">${o.icon ?? escape([...o.appName][0] ?? '')}</span><h1>${name}</h1></div>
${v.others ? notice : form}
</main>
</body>
</html>
`
}
