import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import { prepare,runImport } from '../scripts/importar-presencas.mjs'

const headers = ['Cliente','E-mail','Tipo','Data','Hora']
const row = ['Exemplo',' ONE@example.test ','Cliente','07/12/2026','7:00']
const hash='a'.repeat(64)
const report={...prepare([headers,row]),hash}
const projeto='gwagbwoljsugyqhzwxig'
const env={SUPABASE_URL:'https://'+projeto+'.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'test-only'}
const opts={inicio:report.first,fim:report.last,projeto,aplicar:hash}

test('offline by default; invalid approvals never construct a client', async()=>{
  let count=0
  const factory=()=>{count++; throw Error('unexpected connection')}
  assert.deepEqual(await runImport(report,{},env,factory),{offline:true})
  for(const changes of [{projeto:undefined},{projeto:'wrong'},{aplicar:'b'.repeat(64)},
    {consultar:true},{fim:'2026-12-06'},{inicio:'2026-12-08'},{aplicar:undefined,'confirmar-cobertura':true}]){
    await assert.rejects(runImport(report,{...opts,...changes},env,factory))
  }
  for(const url of ['http://localhost','http://'+projeto+'.supabase.co',env.SUPABASE_URL+'.invalid',
    env.SUPABASE_URL+'/path',env.SUPABASE_URL+'@example.test','https://wrong.supabase.co']){
    await assert.rejects(runImport(report,opts,{...env,SUPABASE_URL:url},factory))
  }
  await assert.rejects(runImport(report,opts,{...env,SUPABASE_SERVICE_ROLE_KEY:''},factory))
  await assert.rejects(runImport({...report,invalid:[4]},opts,env,factory))
  assert.equal(count,0)
})

test('remote mode with mock only: preview, pending lines, replay and uncertain write', async()=>{
  for(const scenario of ['pending','replay','lost','success']){
    const calls=[]
    const fake=url=>({rpc:async(name,args)=>{
      assert.equal(url,env.SUPABASE_URL)
      assert.equal(name,'import_training')
      calls.push(args.p_apply)
      if(scenario==='replay') return {data:{confirmed:true,replay:true,credited:0}}
      if(!args.p_apply) return {data:{preview:true,canConfirm:scenario!=='pending'}}
      if(scenario==='lost') throw Error('private response')
      return {data:{credited:1,confirmed:false}}
    }})
    const result=runImport(report,opts,env,fake)
    if(scenario==='pending') await assert.rejects(result,/pendentes/)
    if(scenario==='lost') await assert.rejects(result,/Consulte antes/)
    if(scenario==='success') assert.equal((await result).credited,1)
    if(scenario==='replay') assert.equal((await result).credited,0)
    assert.deepEqual(calls,['pending','replay'].includes(scenario)?[false]:[false,true])
  }
})

test('real SDK over loopback: consult, apply, coverage and blocked redirects', async t=>{
  const calls=[]
  let redirect=false
  const server=createServer(async(req,res)=>{
    let body=''
    for await(const chunk of req) body+=chunk
    calls.push({path:req.url,...JSON.parse(body)})
    if(redirect){
      res.writeHead(307,{Location:'/unexpected'})
      return res.end()
    }
    res.writeHead(200,{'Content-Type':'application/json'})
    res.end(JSON.stringify({preview:!calls.at(-1).p_apply,canConfirm:true}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const local={...env,SUPABASE_URL:'http://127.0.0.1:'+server.address().port}
  const apply={...opts,projeto:undefined}
  const consult={...apply,aplicar:undefined,consultar:true}
  await runImport(report,consult,local)
  await runImport(report,{...apply,'confirmar-cobertura':true},local)
  redirect=true
  await assert.rejects(runImport(report,apply,local),/Consulte antes/)
  assert.deepEqual(calls.map(c=>[c.p_apply,c.p_confirm]),[[false,false],[false,true],[true,true],[false,false]])
  for(const call of calls){
    assert.equal(call.path,'/rest/v1/rpc/import_training')
    assert.equal(call.p_hash,hash)
    assert.deepEqual(call.p_rows,report.rows)
  }
})
test('Excel: repeated email/day, Excel serials, midnight and excluded rows',()=>{
  const day = (Date.parse('2026-12-07')-Date.parse('1899-12-30'))/86400000
  const report=prepare([headers,row,['A','one@example.test',' cliente ',day,0.5],
    ['A','one@example.test','Cliente',day+1,0],['B','','Funcionário','','']])
  assert.equal(report.repeated,1)
  assert.deepEqual(report.rows.map(r=>r.local_time),['2026-12-07T07:00:00','2026-12-07T12:00:00','2026-12-08T00:00:00'])
  assert.equal(prepare([headers,[...row.slice(0,3),day-1462,0]],true).first,report.first)
})
test('Excel: invalid cells cannot silently roll into another day',()=>{
  const report=prepare([headers,[...row.slice(0,3),'31/02/2026','12:00'],[...row.slice(0,4),'24:01'],['A','','Cliente','07/12/2026']])
  assert.deepEqual(report.invalid,[2,3,4])
  assert.throws(()=>prepare([['E-mail','Data']]))
  assert.throws(()=>prepare([[...headers,'Data']]))
})
