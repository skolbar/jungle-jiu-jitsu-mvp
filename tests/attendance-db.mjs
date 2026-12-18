// Run explicitly with node --test tests/attendance-db.mjs. No host networking or mounts.
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { prepare } from '../scripts/importar-presencas.mjs'

const name = 'jungle-qa-'+randomUUID()
function docker(args, input='') {
  return new Promise((resolve,reject)=>{
    const child=execFile('docker',args,{timeout:90000},(error,out)=>error?reject(error):resolve(out.trim()))
    child.stdin.on('error',()=>{})
    child.stdin.end(input)
  })
}
const sql = text => docker(['exec','-i',name,'psql','-XAtq','-h','/tmp','-U','postgres','-v','ON_ERROR_STOP=1'],text)
const admin=randomUUID(), student=randomUUID(), other=randomUUID()
const ids=Array.from({length:6},()=>randomUUID())
const credit = date => "select public.record_training('"+student+"','"+date+"')->>'credited'"
const count = () => sql("select total_classes,cycle_classes,(select count(*) from public.attendances where student_id='"+student+"') from public.profiles where id='"+student+"'")
const decide = (list,status='approved') => "select public.decide_check_ins('"+admin+"',array["+list.map(i=>"'"+ids[i]+"'").join(',')+"]::uuid[],'"+status+"')"
const runImport = (rows,hash='a',start='2026-01-01',end='2026-01-07',apply=true,confirm=true) =>
  "select public.import_training(repeat('"+hash+"',64),'"+start+"','"+end+"','"+JSON.stringify(rows)+"',"+apply+","+confirm+")"

test('PostgreSQL 17: isolated attendance rehearsal', {timeout:240000}, async t=>{
  await docker(['run','--rm','--pull=never','--network','none','-d','--name',name,'--user','postgres',
    '--entrypoint','bash','public.ecr.aws/supabase/postgres:17.6.1.159','-c',
    'set -e; initdb --no-sync -D /tmp/db -A trust --locale=C.UTF-8 >/dev/null; exec postgres -D /tmp/db -k /tmp -c listen_addresses='])
  t.after(()=>docker(['stop','-t','5',name]))
  for(let attempt=0;attempt<120;attempt++){
    try {await sql('select 1'); break} catch(e) {if(attempt===119)throw e;await wait(700)}
  }
  await sql(`
    create role service_role; create role anon; create role authenticated;
    create table public.profiles(id uuid primary key,email text,role text,full_name text default 'Exemplo',
      belt text default 'white',degree int default 0,total_classes int not null default 0,
      cycle_classes int not null default 0,updated_at timestamptz default now());
    create table public.attendances(id uuid primary key default gen_random_uuid(),student_id uuid references profiles,
      date timestamptz not null,created_at timestamptz default now(),unique(student_id,date));
    create table public.check_ins(id uuid primary key,student_id uuid references profiles,created_at timestamptz,
      validated_by uuid,validated_at timestamptz,status text default 'pending');
    grant all on all tables in schema public to service_role;
    insert into profiles(id,email,role) values ('${admin}','admin@example.test','admin'),
      ('${student}','one@example.test','student'),('${other}','two@example.test','student');
    insert into check_ins(id,student_id,created_at) values
      ${ids.map((id,i)=>"('"+id+"','"+(i===5?other:student)+"','2026-01-0"+(i+1)+" 18:00-03')").join(',')};
    insert into attendances(student_id,date) values ('${other}','2025-01-01 15:00Z'),('${other}','2025-01-01 16:00Z');
  `)
  await sql(readFileSync(new URL('../supabase/sql/005_attendance_integrity.sql',import.meta.url),'utf8'))
  await sql(readFileSync(new URL('../supabase/sql/006_progress.sql',import.meta.url),'utf8'))
  const rpc = async text=> JSON.parse(await sql('set role service_role; '+text))
  await t.test('restricted RPC and historical duplicates unchanged',async()=>{
    await assert.rejects(sql('set role authenticated; '+credit('2026-01-01 10:00Z')),/permission denied/)
    await assert.rejects(sql('set role anon; '+decide([0])),/permission denied/)
    assert.equal(await sql("select count(*) from attendances"),'2')
    await assert.rejects(rpc(credit('2099-01-01 12:00Z')),/Invalid training date/)
    await assert.rejects(rpc(credit('2026-01-01 12:00Z').replace(student,admin)),/Student not found/)
  })
  const {rows}=prepare([['Tipo','E-mail','Data','Hora'],
    ['Cliente','ONE@example.test','01/01/2026','09:00'],['Cliente','one@example.test','01/01/2026','17:00']])
  await t.test('summary distinguishes missing history from old attendance',async()=>{
    const summary=await rpc('select public.training_summary()')
    assert.equal(summary.find(s=>s.id===student).daysSinceLastAttendance,null)
    assert.ok(summary.find(s=>s.id===other).daysSinceLastAttendance>15)
  })
  await t.test('preview, day deduplication, repeat and changed file', async()=>{
    const preview=await rpc(runImport(rows,'a',undefined,undefined,false))
    assert.equal(preview.credited,1)
    assert.equal(preview.repeated,1)
    assert.equal(await count(),'0|0|0')
    assert.equal(await sql('select count(*) from private.training_imports'),'0')
    assert.equal((await rpc(runImport(rows))).credited,1)
    assert.equal((await rpc(runImport(rows))).replay,true)
    assert.equal((await rpc(runImport(rows,'b'))).existing,1)
    assert.equal(await count(),'1|1|1')
  })
  await t.test('unresolved rows, period gaps, timestamp and day boundaries',async()=>{
    const unknown=await rpc(runImport([{...rows[0],email:'missing@example.test'}],'c'))
    assert.deepEqual(unknown.unresolvedLines,[2])
    assert.equal(unknown.confirmed,false)
    await assert.rejects(rpc(runImport(rows,'d','2026-01-09','2026-01-10')),/Coverage gap/)
    await assert.rejects(rpc(runImport(rows,'e','2026-01-02')),/outside period/)
    assert.equal(await sql("select date from attendances where student_id='"+student+"'"),'2026-01-01 12:00:00+00')
    assert.equal(await rpc(credit('2026-01-02 02:59Z')),false)
    assert.equal(await rpc(credit('2026-01-02 03:00Z')),true)
  })
  await t.test('only reviewed IDs, check-in date, replay and rejection',async()=>{
    const first=await rpc(decide([0,1]))
    assert.deepEqual([first.updated,first.credited],[2,0])
    const next=await rpc(decide([1,2]))
    assert.deepEqual([next.updated,next.ignored,next.credited],[1,1,1])
    assert.equal((await rpc(decide([2]))).updated,0)
    assert.equal(await sql("select count(*) from check_ins where status='pending'"),'3')
    assert.equal((await rpc(decide([3],'rejected'))).credited,0)
    assert.equal(await count(),'3|3|3')
  })
  await t.test('failure in last increment rolls back entire batch',async()=>{
    await sql("alter table profiles add constraint fail_test check(id<>'"+other+"' or total_classes=0)")
    await assert.rejects(rpc(decide([4,5])),/fail_test/)
    assert.equal(await count(),'3|3|3')
    assert.equal(await sql("select count(*) from check_ins where status='pending'"),'2')
    await sql('alter table profiles drop constraint fail_test')
  })
  await t.test('parallel writers, two distinct days and repeated requests',async()=>{
    await Promise.all([decide([4]),credit('2026-01-05 15:00Z'),credit('2026-01-06 19:00Z'),
      runImport([{...rows[0],local_time:'2026-01-05T08:00:00'}],'f')].map(rpc))
    assert.equal(await count(),'5|5|5')
    await sql("insert into attendances(student_id,date) select '"+student+"',now()-n*interval '1 second' from generate_series(1,1100) n")
    const summary=await rpc('select public.training_summary()')
    assert.ok(summary.find(s=>s.id===other).daysSinceLastAttendance>15)
    assert.equal(await sql("update profiles set cycle_classes=0 where id='"+student+"' and cycle_classes=3 returning id"),'')
  })
  await t.test('progression, leaves, penalties and reversals',async()=>{
    await sql(readFileSync(new URL('./progress-db.sql',import.meta.url),'utf8'))
  })
  await t.test('simultaneous promotions can only consume one cycle',async()=>{
    await sql("update profiles set cycle_classes=75,total_classes=100 where id='"+student+"'")
    const command=JSON.stringify({action:'promote',expected_belt:'white',expected_degree:0,
      expected_total:100,expected_cycle:75,belt:'white',degree:1})
    const promote="select progress_action('"+admin+"','"+student+"','"+command+"')"
    await assert.rejects(sql('set role authenticated; '+promote),/permission denied/)
    const results=await Promise.allSettled([rpc(promote),rpc(promote)])
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
    assert.match(results.find(r=>r.status==='rejected').reason.message,/Stale or ineligible/)
    assert.equal(await sql("select degree,cycle_classes,total_classes from profiles where id='"+student+"'"),'1|35|100')
  })
  await t.test('only confirmed report closes absence and replay is harmless',async()=>{
    await sql("truncate private.training_imports; insert into private.progress_policy(starts_on) values('2026-01-01'); update profiles set cycle_classes=33,total_classes=50 where id='"+other+"'")
    const report=apply=>runImport(rows,'9','2026-01-01','2026-02-15',apply)
    const balance=()=>sql("select cycle_classes,total_classes from profiles where id='"+other+"'")
    await rpc(report(false))
    assert.equal(await balance(),'33|50')
    const stored=await rpc(report(true))
    // Batch rollback left check-in 5 pending: it must block the loss.
    assert.ok(stored.absences.review.includes(other))
    assert.equal(await balance(),'33|50')
    await rpc(decide([5],'rejected'))
    const closed=await rpc(runImport(rows,'8','2026-01-01','2026-02-15'))
    assert.ok(closed.absences.changes.some(c=>c.studentId===other && c.loss===17))
    assert.equal(await balance(),'16|50')
    assert.equal((await rpc(report(true))).absences,undefined)
    assert.equal(await balance(),'16|50')
    await assert.rejects(sql("set role service_role; delete from private.progress_events"),/permission denied/)
  })
})
