import { spawnSync } from 'node:child_process'

const windows = process.platform === 'win32'
const required = ['CF_ACCESS_TEAM_DOMAIN', 'CF_ACCESS_AUD', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'TURSO_WRITE_AUTH_TOKEN']
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' }
// O Wrangler usa a sessão Cloudflare. As credenciais do banco ficam somente no Worker.
for (const name of required) delete env[name]

function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    shell: windows,
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit'
  })
  if (result.error || result.status !== 0) {
    if (capture) console.error('Não foi possível verificar o Worker. Confira a sessão do Wrangler e as permissões.')
    process.exit(result.status ?? 1)
  }
  return result.stdout
}

run('npm', ['run', 'build:web'])
const names = new Set(JSON.parse(run('npx', ['--no-install', 'wrangler', 'secret', 'list'], true))
  .map(({ name }) => name))
const missing = required.filter((name) => !names.has(name))
if (missing.length) {
  console.error(`Configure estes segredos no Worker antes de publicar: ${missing.join(', ')}`)
  process.exit(1)
}
run('npx', ['--no-install', 'wrangler', 'deploy', '--keep-vars'])
