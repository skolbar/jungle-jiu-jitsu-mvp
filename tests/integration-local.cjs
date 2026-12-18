// Run explicitly from web: node --test tests/integration-local.cjs. No .env or hosted project.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {randomUUID,createHmac}=require('node:crypto')
const {readFileSync}=require('node:fs')
const path=require('node:path')
const {setTimeout:wait}=require('node:timers/promises')
const {createClient}=require('@supabase/supabase-js')
const ts=require('typescript')
const base='jungle-int-'+randomUUID()
const secret=randomUUID()+randomUUID()
const docker=(args,input='')=>execFileSync('docker',args,{input,encoding:'utf8',timeout:45000,stdio:'pipe'}).trim()
const sql=input=>docker(['exec','-i',base,'psql','-XAtq','-h','/tmp','-U','postgres','-v','ON_ERROR_STOP=1'],input)
const root=path.resolve(__dirname,'..')
const mobile=path.resolve(root,'../jungle-jiu-jitsu-mobile/lib')
const local='http://127.0.0.1'
function token(role){
  const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url')
  const value=encode({alg:'HS256',typ:'JWT'})+'.'+encode({role,exp:Math.floor(Date.now()/1000)+3600})
  return value+'.'+createHmac('sha256',secret).update(value).digest('base64url')
}
function load(file,stubs={}){
  const code=ts.transpileModule(readFileSync(file+'.ts','utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
  }).outputText
  const mod={exports:{}}
  function resolve(id){
    if(Object.hasOwn(stubs,id))return stubs[id]
    if(id==='server-only')return {}
    if(id.startsWith('@/'))return load(path.resolve(root,id.slice(2)),stubs)
    if(id.startsWith('.'))return load(path.resolve(path.dirname(file),id),stubs)
    return require(id)
  }
  new Function('require','module','exports',code)(resolve,mod,mod.exports)
  return mod.exports
}
async function ready(fn,label,timeoutMs=21000){
  const started=Date.now()
  let reason='not ready'
  do {
    try {
      const result=await fn()
      if(result===true || result?.ok){
        console.log(label+' ready after '+(Date.now()-started)+'ms')
        return
      }
      reason=result?.status ? 'HTTP '+result.status : 'not ready'
    } catch(error) {
      reason=error.cause?.code || error.code || error.name
    }
    await wait(350)
  } while(Date.now()-started<timeoutMs)
  throw Error(label+' startup failed after '+(Date.now()-started)+'ms: '+reason)
}
const native=process.env.JUNGLE_LOCAL_AVD==='1'
test('Local Auth + PostgREST + PostgreSQL + web routes + mobile client',{timeout:native?1800000:150000},async t=>{
  const names=[]
  const start=(suffix,args)=>{
    const name=base+suffix
    docker(['run','--pull=never','-d','--name',name,...args])
    names.unshift(name)
  }
  t.after(()=>{if(names.length)docker(['rm','-f',...names])})
  start('',['-p','127.0.0.1::5000','-p','127.0.0.1::9999','-p','127.0.0.1::3000','--user','postgres','--entrypoint','bash',
    'public.ecr.aws/supabase/postgres:17.6.1.159','-c',
    'set -e; initdb --no-sync -D /tmp/db -A trust --locale=C.UTF-8 >/dev/null; exec postgres -D /tmp/db -k /tmp -c listen_addresses=127.0.0.1'])
  await ready(()=>sql('select 1')==='1','postgres')
  sql(`create schema auth;
    create role service_role bypassrls; create role anon; create role authenticated;
    create table public.profiles(id uuid primary key,email text,role text,full_name text default 'QA',
      avatar_url text,belt_locked boolean default true,created_at timestamptz default now(),
      belt text default 'white',degree int default 0,total_classes int not null default 0,
      cycle_classes int not null default 0,updated_at timestamptz default now());
    create table public.attendances(id uuid primary key default gen_random_uuid(),student_id uuid references profiles,
      date timestamptz not null,created_at timestamptz default now(),unique(student_id,date));
    create table public.check_ins(id uuid primary key default gen_random_uuid(),student_id uuid references profiles,
      created_at timestamptz default now(),validated_by uuid,validated_at timestamptz,status text default 'pending');
    grant all on all tables in schema public to service_role;
    grant select on profiles to authenticated;
    alter table profiles enable row level security;
    create function auth.uid() returns uuid language sql stable as $$ select (current_setting('request.jwt.claims',true)::json->>'sub')::uuid $$;
    create function qa_admin() returns text language sql security definer as $$ select id::text from public.profiles where role='admin' limit 1 $$;
    create policy qa_read on profiles for select to authenticated using (
      id::text=current_setting('request.jwt.claims',true)::json->>'sub' or (current_setting('request.jwt.claims',true)::json->>'sub') in (select qa_admin()));`)
  for(const f of ['005_attendance_integrity','006_progress'])
    sql(readFileSync(path.join(root,'supabase/sql',f+'.sql'),'utf8'))
  const db='postgres://postgres@127.0.0.1:5432/postgres?sslmode=disable'
  const port=n=>local+':'+Number(docker(['port',base,String(n)]).split(':').at(-1))
  const storage=port(5000),auth=port(9999), rest=port(3000)
  const svc=(suffix,image,env)=>start(suffix,['--network','container:'+base,...Object.entries(env).flatMap(([k,v])=>['-e',k+'='+v]),image])
  svc('-auth','public.ecr.aws/supabase/gotrue:v2.177.0',{
    GOTRUE_API_HOST:'0.0.0.0',GOTRUE_API_PORT:9999,API_EXTERNAL_URL:auth,GOTRUE_SITE_URL:local,
    GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:db+'&search_path=auth',GOTRUE_JWT_SECRET:secret,
    GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',
    GOTRUE_MAILER_AUTOCONFIRM:true,GOTRUE_EXTERNAL_EMAIL_ENABLED:true})
  svc('-rest','postgrest/postgrest:v12.2.12',{PGRST_DB_URI:db,PGRST_JWT_SECRET:secret,PGRST_DB_ANON_ROLE:'anon'})
  const http=global.fetch
  await ready(()=>http(auth+'/health',{signal:AbortSignal.timeout(3000)}),'Auth')
  await ready(()=>http(rest+'/',{signal:AbortSignal.timeout(3000)}),'PostgREST')
  const anon=token('anon'), service=token('service_role')
  const url=local+':45671'
  const env={NEXT_PUBLIC_SUPABASE_URL:url,NEXT_PUBLIC_SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:service,EXPO_PUBLIC_WEB_API_URL:url}
  const old={...process.env}
  Object.assign(process.env,env)
  t.after(()=>{global.fetch=http;for(const k of Object.keys(env))if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k]})
  const routes=new Map()
  global.fetch=async(input,opts)=>{
    const req=new Request(input,opts)
    const u=new URL(req.url)
    assert.equal(u.origin,url)
    for(const [prefix,host] of [['/auth/v1',auth],['/rest/v1',rest],['/storage/v1',storage]]){
      if(u.pathname.startsWith(prefix+'/'))return http(host+u.pathname.slice(prefix.length)+u.search,{
        method:req.method,headers:req.headers,body:req.body?await req.arrayBuffer():undefined,redirect:'error'})
    }
    const route=routes.get(u.pathname)
    assert.ok(route,u.pathname)
    return route.module[req.method](req,{params:Promise.resolve({id:route.id})})
  }
  const client=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
  const system=client(service)
  async function account(role){
    const email=role+'@example.test',password=randomUUID()
    const created=await system.auth.admin.createUser({email,password,email_confirm:true})
    assert.ifError(created.error)
    const id=created.data.user.id
    sql(`insert into profiles(id,email,role) values ('${id}','${email}','${role}')`)
    const supabase=client(anon)
    const login=await supabase.auth.signInWithPassword({email,password})
    assert.ifError(login.error)
    assert.equal(login.data.user.id,id)
    return {id,supabase,api:load(path.join(mobile,'api'),{'./supabase':{supabase}}),password}
  }
  const admin=await account('admin'), student=await account('student')
  const id=student.id
  function route(file,key,subject){
    routes.set('/api/'+key,{id:subject,module:load(path.join(root,'app/api',file,'route'))})
  }
  route('check-ins/bulk','check-ins/bulk')
  route('attendances','attendances')
  route('students/[id]','students/'+id,id)
  for(const who of [student,admin])route('students/[id]/progress','students/'+who.id+'/progress',who.id)
  if(native){
    route('attendances/last','attendances/last')
    route('admin/absences','admin/absences')
    sql(`grant select on attendances to authenticated;
      alter table attendances enable row level security;
      create policy qa_presence on attendances for select to authenticated using (
        student_id=auth.uid() or auth.uid()::text=qa_admin());
      update profiles set full_name='Professor QA' where role='admin';
      update profiles set full_name='Aluno QA',degree=2,total_classes=155,cycle_classes=75 where role='student';`)
    const server=require('node:http').createServer(async(req,res)=>{
      try{
        const u=new URL(req.url,url)
        const login=u.pathname==='/auth/v1/token' && req.method==='POST'
        const logout=u.pathname==='/auth/v1/logout' && req.method==='POST'
        const read=req.method==='GET' && (routes.has(u.pathname) ||
          ['/auth/v1/user','/rest/v1/profiles','/rest/v1/attendances'].includes(u.pathname))
        if(u.origin!==url || !(login||logout||read))return res.writeHead(403).end()
        const headers={'content-type':'application/json'}
        for(const name of ['authorization','accept','prefer','range'])if(req.headers[name])headers[name]=req.headers[name]
        let body
        if(login){
          let raw=''
          for await(const chunk of req)raw+=chunk
          const data=JSON.parse(raw)
          if(u.searchParams.get('grant_type')==='password'){
            const user=data.email==='student@example.test'?student:data.email==='admin@example.test'?admin:null
            if(!user||data.password!=='LocalQA8')return res.writeHead(400).end('{}')
            data.password=user.password
          }
          body=JSON.stringify(data)
        }
        const result=await global.fetch(u.href,{method:req.method,headers,body})
        console.log(req.method,u.pathname.replace(id,':student'),result.status)
        for(const key of ['content-range','content-type'])if(result.headers.has(key))res.setHeader(key,result.headers.get(key))
        res.writeHead(result.status).end(Buffer.from(await result.arrayBuffer()))
      }catch{res.writeHead(500).end()}
    })
    t.after(()=>server.close())
    await new Promise((resolve,reject)=>{
      server.once('error',reject)
      server.listen(17880,'127.0.0.1',()=>console.log('QA local ready'))
      const stop=setTimeout(resolve,1500000)
      process.once('SIGINT',()=>{clearTimeout(stop);resolve()})
      const fs=require('node:fs')
      const done=path.join(root,'tests',base+'.stop')
      const timer=setInterval(()=>{if(fs.existsSync(done)){clearTimeout(stop);resolve()}},1000)
      t.after(()=>clearInterval(timer))
      console.log('QA stop file:',base+'.stop')
    })
    return
  }
  const state=()=>sql("select belt,degree,total_classes,cycle_classes from profiles where id='"+id+"'")
  await t.test('student can read own history but not another profile or record training',async()=>{
    await student.api.apiRequest('/api/students/'+id+'/progress')
    await assert.rejects(student.api.apiRequest('/api/students/'+admin.id+'/progress'),/acesso/)
    await assert.rejects(student.api.registerAttendance(id),/acesso/)
    assert.equal(state(),'white|0|0|0')
  })
  await t.test('concurrent same-day submissions credit exactly once',async()=>{
    const result=await Promise.all([1,2].map(()=>admin.api.registerAttendance(id,'2026-01-02')))
    assert.deepEqual(result.map(r=>r.credited).sort(),[false,true])
    assert.equal(state(),'white|0|1|1')
  })
  await t.test('bulk accepts only reviewed IDs; legacy unscoped request changes nothing',async()=>{
    const first=randomUUID(), second=randomUUID()
    sql(`insert into check_ins(id,student_id,created_at) values
      ('${first}','${id}','2026-01-03 15:00Z'),('${second}','${id}','2026-01-04 15:00Z')`)
    await assert.rejects(admin.api.apiRequest('/api/check-ins/bulk',{method:'PATCH',body:{status:'approved'}}),/Conflito/)
    assert.equal(sql("select count(*) from check_ins where status='pending'"),'2')
    const result=await admin.api.decideAllCheckIns([first],'approved')
    assert.deepEqual(result,{updated:1,ignored:0,credited:1})
    assert.equal(sql("select id from check_ins where status='pending'"),second)
    assert.equal(state(),'white|0|2|2')
  })
  await t.test('lost response after commit: no automatic retry or double credit',async()=>{
    const gateway=global.fetch
    let writes=0
    global.fetch=async(input,opts)=>{
      const response=await gateway(input,opts)
      if(input===url+'/api/attendances' && opts.method==='POST' && response.ok){
        writes++
        throw new TypeError('response lost')
      }
      return response
    }
    try{
      await assert.rejects(admin.api.registerAttendance(id,'2026-01-05'),/Confira o resultado/)
    }finally{global.fetch=gateway}
    assert.equal(writes,1)
    assert.equal(state(),'white|0|3|3')
    assert.equal((await admin.api.registerAttendance(id,'2026-01-05')).credited,false)
    assert.equal(state(),'white|0|3|3')
  })
  await t.test('legacy grade keeps remainder; new belt resets cycle; stale retry conflicts',async()=>{
    sql("update profiles set degree=2,total_classes=155,cycle_classes=75 where id='"+id+"'")
    await admin.api.updateStudent(id,{belt:'white',degree:3,reset_cycle_classes:true})
    assert.equal(state(),'white|3|155|35')
    sql("update profiles set degree=4,total_classes=225,cycle_classes=65 where id='"+id+"'")
    const body={belt:'blue',degree:0,reset_cycle_classes:true,expected_belt:'white',expected_degree:4,expected_cycle:65,expected_total:225}
    await admin.api.updateStudent(id,body)
    await assert.rejects(admin.api.updateStudent(id,body),/Conflito/)
    assert.equal(state(),'blue|0|225|0')
  })
  await t.test('importer: preview, one credit per day, confirmed replay',async()=>{
    const {prepare,runImport}=await import('../scripts/importar-presencas.mjs')
    const report={hash:'a'.repeat(64),...prepare([
      ['Tipo','E-mail','Data','Hora'],
      ['Cliente','student@example.test','10/01/2026','08:00'],
      ['Cliente','student@example.test','10/01/2026','19:00'],
    ])}
    const target={SUPABASE_URL:url,SUPABASE_SERVICE_ROLE_KEY:service}
    const period={inicio:report.first,fim:report.last}
    const preview=await runImport(report,{...period,consultar:true},target)
    assert.equal(preview.credited,1)
    assert.equal(preview.repeated,1)
    assert.equal(state(),'blue|0|225|0')
    const apply={...period,aplicar:report.hash,'confirmar-cobertura':true}
    const saved=await runImport(report,apply,target)
    assert.equal(saved.confirmed,true)
    assert.equal(saved.credited,1)
    assert.equal(state(),'blue|0|226|1')
    const replay=await runImport(report,apply,target)
    assert.equal(replay.replay,true)
    assert.equal(replay.credited,0)
    assert.equal(state(),'blue|0|226|1')
  })
  await t.test('Storage: admin publishes valid image, student reads, failed upload preserves original',async()=>{
    sql(`create role supabase_storage_admin login superuser;
      create schema storage authorization supabase_storage_admin;
      grant usage on schema auth,private to authenticated,service_role;
      create function private.is_admin(actor uuid) returns boolean language sql security definer as $$
        select exists(select 1 from public.profiles where id=actor and role='admin') $$;`)
    svc('-storage','public.ecr.aws/supabase/storage-api:v1.25.7',{
      ANON_KEY:anon,SERVICE_KEY:service,POSTGREST_URL:rest,PGRST_JWT_SECRET:secret,
      DATABASE_URL:db.replace('postgres@','supabase_storage_admin@'),FILE_SIZE_LIMIT:'8388608',
      STORAGE_BACKEND:'file',FILE_STORAGE_BACKEND_PATH:'/tmp/storage',TENANT_ID:'qa',REGION:'local',GLOBAL_S3_BUCKET:'qa'})
    await ready(()=>http(storage+'/status',{signal:AbortSignal.timeout(3000)}),'Storage',45000)
    const migration=readFileSync(path.join(root,'supabase/sql/003_partners_foundation_20260820.sql'),'utf8')
    const begin=migration.indexOf('INSERT INTO storage.buckets')
    assert.ok(begin>0)
    sql('begin; grant usage on schema storage to authenticated,service_role; grant all on all tables in schema storage to authenticated,service_role; '+migration.slice(begin))
    const image=await require('sharp')({create:{width:1080,height:1350,channels:3,background:'white'}}).png().toBuffer()
    const checks=load(path.join(mobile,'image-validation'))
    checks.validateImage({width:1080,height:1350,type:'image/png',size:image.length},true)
    checks.checkSignature(image,'image/png')
    const bucket=who=>who.supabase.storage.from('partner-media')
    const upload=(who,key)=>bucket(who).upload(key,image,{contentType:'image/png'})
    assert.ifError((await upload(admin,'slide.png')).error)
    const refused=await upload(student,'other.png')
    assert.ok(refused.error)
    assert.equal(sql("select count(*) from storage.objects where bucket_id='partner-media' and name='other.png'"),'0')
    assert.ok((await upload(admin,'slide.png')).error)
    const result=await fetch(bucket(student).getPublicUrl('slide.png').data.publicUrl)
    assert.equal(result.status,200)
    assert.ok(image.equals(Buffer.from(await result.arrayBuffer())))
  })
  await t.test('refresh retains identity, logout removes local access',async()=>{
    const renewed=await student.supabase.auth.refreshSession()
    assert.ifError(renewed.error)
    assert.equal(renewed.data.user.id,id)
    const history=()=>student.api.apiRequest('/api/students/'+id+'/progress')
    await history()
    assert.ifError((await student.supabase.auth.signOut()).error)
    await assert.rejects(history(),/expirada/)
  })
})
