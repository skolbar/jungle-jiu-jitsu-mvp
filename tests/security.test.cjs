const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { NextRequest } = require('next/server')

// Transpile isolated server modules; all database/auth access is mocked.
function load(relative, mocks = {}) {
  const filename = path.resolve(__dirname, '..', relative)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const loadedModule = { exports: {} }
  const localRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name]
    if (name === 'server-only') return {}
    if (name.startsWith('@/')) return load(`${name.slice(2)}.ts`, mocks)
    return require(name)
  }
  new Function('require', 'module', 'exports', code)(localRequire, loadedModule, loadedModule.exports)
  return loadedModule.exports
}

test('setup is disabled in production even when flag is enabled', () => {
  const oldEnv = process.env.NODE_ENV
  const oldFlag = process.env.ENABLE_SETUP_ROUTES
  try {
    process.env.NODE_ENV = 'production'
    process.env.ENABLE_SETUP_ROUTES = 'true'
    assert.equal(load('lib/setup/access.ts').isSetupRoutesEnabled(), false)
  } finally {
    if (oldEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldEnv
    if (oldFlag === undefined) delete process.env.ENABLE_SETUP_ROUTES; else process.env.ENABLE_SETUP_ROUTES = oldFlag
  }
})

const validation = load('lib/api/validation.ts')
test('URLs reject executable schemes and embedded credentials', () => {
  for (const image_url of ['not a URL', 'javascript:alert(1)', 'data:text/html,test', 'file:///etc/passwd', 'https://user:pass@example.com']) {
    assert.equal(validation.partnerPayloadSchema.safeParse({ image_url }).success, false)
    assert.equal(validation.profileUpdateSchema.safeParse({ avatar_url: image_url }).success, false)
  }
  assert.equal(validation.partnerPayloadSchema.safeParse({ image_url: 'https://example.com/image.png' }).success, true)
})
test('body parser rejects oversized and malformed input', async () => {
  const request = (body) => new Request('https://app.test/api/profile', { method: 'PATCH', body })
  assert.equal((await validation.parseJsonBody(request('x'.repeat(65537)), validation.profileUpdateSchema)).response.status, 413)
  assert.equal((await validation.parseJsonBody(request('{'), validation.profileUpdateSchema)).response.status, 400)
  const valid = await validation.parseJsonBody(request('{"full_name":" Student "}'), validation.profileUpdateSchema)
  assert.equal(valid.data.full_name, 'Student')
})
test('editing name does not request a cycle reset by default', () => {
  assert.equal(validation.studentPatchSchema.parse({ full_name: 'Student' }).reset_cycle_classes, false)
})

function authModule({ user = { id: 'test-user' }, authError = null, profile = { id: 'test-user', role: 'student' }, profileError = null } = {}) {
  const client = {
    auth: { getUser: async () => ({ data: { user }, error: authError }) },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: profile, error: profileError }) }) }) }),
  }
  return load('lib/auth/api-auth.ts', { '@/lib/supabase/server': { createServerClient: async () => client } })
}
test('student cannot use admin endpoints', async () => {
  assert.equal((await authModule().requireAdminProfile()).response.status, 403)
})
test('missing auth remains unauthorized, temporary auth failure is not a logout', async () => {
  assert.equal((await authModule({ user: null }).requireAuthenticatedProfile()).response.status, 401)
  assert.equal((await authModule({ authError: { status: 503 } }).requireAuthenticatedProfile()).response.status, 503)
  assert.equal((await authModule({ profileError: { code: '08006' } }).requireAuthenticatedProfile()).response.status, 503)
})
test('cross-origin mutations fail before authentication/database access', async () => {
  const request = new Request('https://app.test/api/profile', { method: 'PATCH', headers: { origin: 'https://attacker.test' } })
  assert.equal((await authModule().requireAuthenticatedProfile(request)).response.status, 403)
})
test('malformed Authorization cannot fall back to a valid cookie session', async () => {
  const request = new Request('https://app.test/api/profile', { headers: { authorization: 'Bearer token extra' } })
  assert.equal((await authModule().requireAuthenticatedProfile(request)).response.status, 401)
})

function proxyModule(result, onRefresh) {
  return load('lib/supabase/proxy.ts', {
    '@supabase/ssr': { createServerClient: (_url, _key, options) => ({ auth: { getUser: async () => {
      onRefresh?.(options)
      return result
    } } }) },
  })
}
test('forged cookie does not authenticate protected pages including partners', async () => {
  const proxy = proxyModule({ data: { user: null }, error: null })
  const request = new NextRequest('https://app.test/parceiros?private=1', { headers: { cookie: 'sb-fake-auth-token=forged' } })
  const result = await proxy.updateSession(request)
  assert.equal(result.status, 307)
  assert.equal(result.headers.get('location'), 'https://app.test/login')
})
test('refresh propagates cookies to request and response without caching', async () => {
  const proxy = proxyModule({ data: { user: { id: 'u' } }, error: null }, ({ cookies }) => {
    cookies.setAll([{ name: 'sb-test-auth-token', value: 'refreshed', options: { path: '/' } }])
  })
  const request = new NextRequest('https://app.test/student/home')
  const result = await proxy.updateSession(request)
  assert.equal(request.cookies.get('sb-test-auth-token').value, 'refreshed')
  assert.equal(result.cookies.get('sb-test-auth-token').value, 'refreshed')
  assert.match(result.headers.get('cache-control'), /no-store/)
})
test('temporary auth error returns 503 instead of deleting the session', async () => {
  const proxy = proxyModule({ data: { user: null }, error: { name: 'AuthRetryableFetchError' } })
  const result = await proxy.updateSession(new NextRequest('https://app.test/dashboard'))
  assert.equal(result.status, 503)
  assert.equal(result.headers.get('location'), null)
  assert.equal(result.cookies.getAll().length, 0)
})
test('public pages and mobile API do not trigger proxy auth', async () => {
  const proxy = proxyModule(null, () => { throw new Error('Unexpected auth call') })
  for (const url of ['/login', '/politica-de-privacidade', '/api/students']) {
    assert.equal((await proxy.updateSession(new NextRequest(`https://app.test${url}`))).status, 200)
  }
})

test('legacy writes are retired without touching the database', async () => {
  const route = load('app/api/students/route.ts', {
    '@/lib/auth/api-auth': { requireAdminProfile: async () => ({}), isAuthFailure: () => false },
  })
  assert.equal((await route.POST(new Request('https://app.test/api/students'))).status, 410)
  assert.equal((await route.PUT(new Request('https://app.test/api/students'))).status, 410)
})

test('white belt promotions consume 40 classes and keep the surplus', async () => {
  for (const degree of [0, 4]) {
    const student = { belt: 'white', degree, cycle_classes: 43 }
    let patch
    const query = {
      select: () => query,
      eq: () => query,
      single: async () => ({ data: student }),
      update: (values) => { patch = values; return query },
      maybeSingle: async () => ({ data: patch }),
    }
    const route = load('app/api/students/[id]/route.ts', {
      '@/lib/auth/api-auth': {
        requireAdminProfile: async () => ({ supabase: { from: () => query } }),
        isAuthFailure: () => false,
      },
    })
    const result = await route.PATCH(new Request('https://app.test/api/students/test', {
      method: 'PATCH',
      body: JSON.stringify({ belt: degree === 4 ? 'blue' : 'white', degree: degree === 4 ? 0 : 1, reset_cycle_classes: true }),
    }), { params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }) })
    assert.equal(result.status, 200)
    assert.equal(patch.cycle_classes, 3)
    assert.equal(Object.hasOwn(patch, 'total_classes'), false)
  }
})

test('concurrent class changes return conflict instead of overwriting counters', async () => {
  const filters = []
  const query = {
    select: () => query,
    eq: (field, value) => { filters.push([field, value]); return query },
    single: async () => ({ data: { total_classes: 10, cycle_classes: 5 }, error: null }),
    update: () => query,
    maybeSingle: async () => ({ data: null, error: null }),
  }
  const route = load('app/api/students/[id]/add-classes/route.ts', {
    '@/lib/auth/api-auth': {
      requireAdminProfile: async () => ({ supabase: { from: () => query } }),
      isAuthFailure: () => false,
    },
  })
  const result = await route.PATCH(new Request('https://app.test/api/students/test/add-classes', {
    method: 'PATCH', body: JSON.stringify({ quantity: 4 }),
  }), { params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }) })
  assert.equal(result.status, 409)
  assert.ok(filters.some(([key, value]) => key === 'total_classes' && value === 10))
  assert.ok(filters.some(([key, value]) => key === 'cycle_classes' && value === 5))
})
