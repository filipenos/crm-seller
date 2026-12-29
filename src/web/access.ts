import { createRemoteJWKSet, jwtVerify } from 'jose'

export interface AccessConfig {
  CF_ACCESS_TEAM_DOMAIN: string
  CF_ACCESS_AUD: string
}

let teamKeys: { issuer: string; jwks: ReturnType<typeof createRemoteJWKSet> } | undefined

export async function hasAccess(request: Request, env: AccessConfig): Promise<boolean> {
  const token = request.headers.get('Cf-Access-Jwt-Assertion')
  if (!token || !env.CF_ACCESS_AUD || !env.CF_ACCESS_TEAM_DOMAIN) return false
  try {
    const team = new URL(env.CF_ACCESS_TEAM_DOMAIN)
    if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(team.origin) ||
      team.username || team.password || team.pathname !== '/' || team.search || team.hash) return false

    if (teamKeys?.issuer !== team.origin) {
      teamKeys = {
        issuer: team.origin,
        jwks: createRemoteJWKSet(new URL('/cdn-cgi/access/certs', team), { timeoutDuration: 5000 })
      }
    }

    const { payload } = await jwtVerify(token, teamKeys.jwks, {
      issuer: team.origin,
      audience: env.CF_ACCESS_AUD,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'iat']
    })
    return typeof payload.email === 'string' && payload.email.length > 0
  } catch {
    return false
  }
}
