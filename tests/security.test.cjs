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

test('promotion sends confirmed counters, legacy clients use current counters and edits never change cycle', async () => {
  const student = { belt: 'white', degree: 2, cycle_classes: 75, total_classes: 120 }
  let patch, command
  const query = {
    select: () => query, eq: () => query, single: async () => ({ data: student }),
    update: values => { patch = values; return query }, maybeSingle: async () => ({ data: patch }),
  }
  const route = load('app/api/students/[id]/route.ts', {
    '@/lib/auth/api-auth': {
      requireAdminProfile: async () => ({ user: { id: ids[0] }, supabase: { from: () => query } }),
      isAuthFailure: () => false,
    },
    '@/lib/supabase/admin': {createAdminClient:()=>({rpc:async(name,params)=>{
      assert.equal(name,'progress_action')
      assert.equal(params.p_actor,ids[0])
      assert.equal(params.p_student,ids[1])
      command=params.p_command
      return command.expected_cycle===75 ? {data:{cycle_classes:35}} : {error:{code:'P0001'}}
    }})},
  })
  const call=body=>route.PATCH(req(body),{params:Promise.resolve({id:ids[1]})})
  const body={belt:'white',degree:3,reset_cycle_classes:true}
  assert.equal((await call(body)).status,200)
  assert.deepEqual(command,{action:'promote',belt:'white',degree:3,expected_cycle:75,expected_total:120,expected_degree:2,expected_belt:'white'})
  assert.equal((await call({...body,expected_cycle:74,expected_total:120,expected_degree:2,expected_belt:'white'})).status,409)
  assert.equal((await call({degree:1})).status,200)
  assert.equal(patch.degree,1)
  assert.ok(!('cycle_classes' in patch || 'total_classes' in patch))
})

test('absence simulation defaults to read-only and progress mutations require admin',async()=>{
  const {route,calls}=trainingRoute('admin/absences',{data:{}})
  assert.equal((await route.POST(req({}))).status,200)
  assert.deepEqual(calls,[{name:'process_absences',params:{p_apply:false}}])
  for(const path of ['admin/absences','students/[id]/progress']){
    const denied=trainingRoute(path,null,true)
    assert.equal((await denied.route.POST(req({apply:true}),{params:Promise.resolve({id:ids[1]})})).status,403)
    assert.equal(denied.calls.length,0)
  }
})

test('private history and justification validation',async()=>{
  const {route,calls}=trainingRoute('students/[id]/progress',null)
  const other={params:Promise.resolve({id:ids[1]})}
  assert.equal((await route.GET(req({}),other)).status,403)
  for (const body of [{action:'reverse',eventId:ids[0],reason:' '},{action:'leave',start:'2026-01-20',end:'2026-01-01'}]){
    assert.equal((await route.POST(req(body),other)).status,400)
  }
  assert.equal(calls.length,0)
})

const ids = ['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222']
function trainingRoute(path, result, denied=false) {
  const calls = []
  const route=load('app/api/'+path+'/route.ts', {
    '@/lib/auth/api-auth': {
      requireAuthenticatedProfile:async()=>({user:{id:ids[0]},profile:{role:"student"}}),
      requireAdminProfile:async()=>denied?{response:new Response(null,{status:403})}:{user:{id:ids[0]}},
      isAuthFailure:auth=>'response' in auth,
    },
    '@/lib/supabase/admin': {createAdminClient:()=>({
      rpc:async(name,params)=>{calls.push({name,params});return result},
    })},
  })
  return {route,calls}
}
const req = body=>new Request('https://app.test/',{method:'PATCH',body:JSON.stringify(body)})

test('attendance: no service RPC before admin check',async()=>{
  for(const [path,method] of [['attendances','POST'],['check-ins','PATCH'],['check-ins/bulk','PATCH'],['attendances/last','GET']]){
    const {route,calls}=trainingRoute(path,null,true)
    assert.equal((await route[method](req({}))).status,403)
    assert.equal(calls.length,0)
  }
})
test('attendance: strict date and duplicate response',async()=>{
  const {route,calls}=trainingRoute('attendances',{data:{credited:false,id:ids[1]}})
  assert.equal((await route.POST(req({studentId:ids[1],date:'2026-02-31'}))).status,400)
  const res=await route.POST(req({studentId:ids[1],date:'2026-01-01'}))
  assert.equal((await res.json()).credited,false)
  assert.deepEqual(calls,[{name:'record_training',params:{p_student:ids[1],p_at:'2026-01-01T12:00:00-03:00'}}])
})
test('batch: reject missing or repeated IDs, keep only confirmed selection',async()=>{
  const data={updated:1,ignored:1,credited:0}
  const {route,calls}=trainingRoute('check-ins/bulk',{data})
  for(const bad of [undefined,[],[ids[0],ids[0]]]){
    assert.ok((await route.PATCH(req({ids:bad,status:'approved'}))).status>=400)
  }
  assert.deepEqual(await (await route.PATCH(req({ids,status:'approved'}))).json(),data)
  assert.deepEqual(calls,[{name:'decide_check_ins',params:{p_admin:ids[0],p_ids:ids,p_status:'approved'}}])
})
test('check-in: stale operation returns a conflict',async()=>{
  const {route}=trainingRoute('check-ins',{data:{decision:null}})
  assert.equal((await route.PATCH(req({id:ids[1],status:'approved'}))).status,409)
})
