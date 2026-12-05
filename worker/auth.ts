import type { Context, MiddlewareHandler } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { addDays, emailLayout, now, randomToken, sendEmail, sha256, uuid, type Env } from './lib'

export const SESSION_COOKIE = 'ultima_session'
const SESSION_DAYS = 30
const LINK_MINUTES = 20

export interface CurrentUser {
  id: string
  email: string
  full_name: string | null
  account_role: 'super_admin' | 'admin' | 'dispatcher' | 'operator' | null
  ultima_admin: number
  dispatcher_access_revoked: number
  current_membership_id: string | null
  // derived
  isStaff: boolean
  isDispatcher: boolean
  canDispatch: boolean
  membership: { id: string; company_id: string; company_admin: boolean } | null
}

export type AppEnv = { Bindings: Env; Variables: { user: CurrentUser | null } }
export type Ctx = Context<AppEnv>

/** Loads the signed-in user (if any) from the session cookie. */
export const loadUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('user', null)
  const token = getCookie(c, SESSION_COOKIE)
  if (token) {
    const row = await c.env.DB.prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.expires_at > ? AND u.disabled = 0`,
    )
      .bind(await sha256(token), now())
      .first<Omit<CurrentUser, 'isStaff' | 'isDispatcher' | 'canDispatch' | 'membership'>>()
    if (row) {
      const membership = row.current_membership_id
        ? await c.env.DB.prepare(
            `SELECT id, company_id, company_admin FROM operator_memberships WHERE id = ? AND member_id = ? AND active = 1`,
          )
            .bind(row.current_membership_id, row.id)
            .first<{ id: string; company_id: string; company_admin: number }>()
        : null
      const isStaff = Boolean(row.ultima_admin) && (row.account_role === 'admin' || row.account_role === 'super_admin' || row.account_role === null)
      const isDispatcher = row.account_role === 'dispatcher' && !row.dispatcher_access_revoked
      c.set('user', {
        ...row,
        isStaff,
        isDispatcher,
        canDispatch: isStaff || isDispatcher,
        membership: membership ? { id: membership.id, company_id: membership.company_id, company_admin: Boolean(membership.company_admin) } : null,
      })
    }
  }
  await next()
}

/** Block cross-site form posts: every state-changing API call must carry this header (browsers can't add it cross-site without CORS). */
export const csrfGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && c.req.header('X-Requested-With') !== 'ultima') {
    throw new HTTPException(403, { message: 'Missing request header' })
  }
  await next()
}

export function requireUser(c: Ctx) {
  const u = c.get('user')
  if (!u) throw new HTTPException(401, { message: 'Please sign in' })
  return u
}
export function requireStaff(c: Ctx) {
  const u = requireUser(c)
  if (!u.isStaff) throw new HTTPException(403, { message: 'Only Ultima staff can do this' })
  return u
}
export function requireDispatch(c: Ctx) {
  const u = requireUser(c)
  if (!u.canDispatch) throw new HTTPException(403, { message: 'Only dispatchers and staff can do this' })
  return u
}
export function requireMember(c: Ctx) {
  const u = requireUser(c)
  if (!u.membership) throw new HTTPException(403, { message: 'You are not linked to an operator company' })
  return { user: u, membership: u.membership }
}

/** Email a one-time sign-in link. Only for known users or emails with a pending invitation. */
function isBootstrapAdmin(env: Env, email: string) {
  const admin = env.ADMIN_EMAIL?.trim().toLowerCase()
  return !!admin && admin === email.trim().toLowerCase()
}

export async function sendSignInLink(env: Env, rawEmail: string, purpose: 'sign_in' | 'invite' = 'sign_in') {
  const email = rawEmail.trim().toLowerCase()
  if (!email.includes('@')) return { ok: true }
  const bootstrap = isBootstrapAdmin(env, email)

  const known = await env.DB.prepare(
    `SELECT 1 FROM users WHERE email = ? AND disabled = 0
     UNION SELECT 1 FROM operator_memberships WHERE invitation_email = ? AND member_id IS NULL AND active = 1 LIMIT 1`,
  )
    .bind(email, email)
    .first()
  if (!known && !bootstrap) return { ok: true } // don't reveal which emails exist

  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?`)
    .bind(email, new Date(Date.now() - 3_600_000).toISOString())
    .first<{ n: number }>()
  if ((recent?.n ?? 0) >= 5) return { ok: true }

  const token = randomToken()
  await env.DB.prepare(`INSERT INTO login_tokens (id, email, expires_at) VALUES (?, ?, ?)`)
    .bind(await sha256(token), email, new Date(Date.now() + LINK_MINUTES * 60_000).toISOString())
    .run()
  const url = `${env.APP_URL}/auth/verify?token=${encodeURIComponent(token)}`

  if (env.DEV_LOGIN_LINKS === 'true') return { ok: true, devLink: url }

  const invite = purpose === 'invite'
  await sendEmail(
    env,
    email,
    invite ? "You're invited to Ultima" : 'Your Ultima sign-in link',
    emailLayout(
      invite ? "You've been invited to Ultima" : 'Sign in to Ultima',
      invite
        ? ['Ultima has set up an account for you on the operator network.', `This link works once and expires in ${LINK_MINUTES} minutes. You can always request a new one from the sign-in page.`]
        : [`Use the button below to sign in. The link works once and expires in ${LINK_MINUTES} minutes.`, "If you didn't ask for this, you can ignore this email."],
      { label: invite ? 'Accept invitation' : 'Sign in', url },
    ),
  )
  return { ok: true }
}

/** Exchange an emailed token for a session cookie. Creates the user on first sign-in from an invitation. */
export async function verifySignIn(c: Ctx, token: string) {
  const db = c.env.DB
  const hash = await sha256(token)
  const t = await db.prepare(`SELECT * FROM login_tokens WHERE id = ? AND used_at IS NULL AND expires_at > ?`).bind(hash, now()).first<{ email: string }>()
  if (!t) throw new HTTPException(400, { message: 'This sign-in link has expired or was already used. Please request a new one.' })
  await db.prepare(`UPDATE login_tokens SET used_at = ? WHERE id = ?`).bind(now(), hash).run()

  let user = await db.prepare(`SELECT id, current_membership_id, account_role FROM users WHERE email = ? AND disabled = 0`).bind(t.email).first<{ id: string; current_membership_id: string | null; account_role: string | null }>()
  if (!user) {
    const id = uuid()
    await db.prepare(`INSERT INTO users (id, email) VALUES (?, ?)`).bind(id, t.email).run()
    user = { id, current_membership_id: null, account_role: null }
  }

  if (isBootstrapAdmin(c.env, t.email)) {
    await db.prepare(`UPDATE users SET account_role = 'super_admin', ultima_admin = 1 WHERE id = ?`).bind(user.id).run()
  }

  // Link any pending invitations for this email and mark them accepted.
  const pending = await db.prepare(
    `SELECT id FROM operator_memberships WHERE invitation_email = ? AND (member_id IS NULL OR member_id = ?) AND invitation_accepted_at IS NULL AND active = 1
     ORDER BY invitation_sent_at DESC`,
  )
    .bind(t.email, user.id)
    .all<{ id: string }>()
  for (const m of pending.results) {
    await db.prepare(`UPDATE operator_memberships SET member_id = ?, invitation_accepted_at = ? WHERE id = ?`).bind(user.id, now(), m.id).run()
  }
  if (pending.results.length && !user.current_membership_id) {
    await db.prepare(`UPDATE users SET current_membership_id = ?, account_role = COALESCE(account_role, 'operator') WHERE id = ?`).bind(pending.results[0].id, user.id).run()
  }

  const sessionToken = randomToken()
  await db.batch([
    db.prepare(`INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)`).bind(await sha256(sessionToken), user.id, addDays(SESSION_DAYS)),
    db.prepare(`UPDATE users SET last_sign_in_at = ? WHERE id = ?`).bind(now(), user.id),
    db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).bind(now()),
    db.prepare(`DELETE FROM login_tokens WHERE expires_at < ?`).bind(addDays(-1)),
  ])
  setCookie(c, SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_DAYS * 86_400,
  })
}

export async function signOut(c: Ctx) {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) await c.env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(await sha256(token)).run()
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
}
