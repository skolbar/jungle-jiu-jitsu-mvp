"use client"

import {useState} from 'react'
import {CalendarDays,ChevronDown,ChevronLeft,ChevronRight,RefreshCw} from 'lucide-react'
import {belts,date,filters,movement,status,useHistory,useRoster,warning,type Student} from '@/lib/use-progress'

const field='rounded-md border bg-background px-3 py-2 text-sm min-w-0 w-full'
const link='text-primary font-semibold text-sm py-2 disabled:opacity-50'
const panel='rounded-lg border p-4 space-y-3 bg-card text-card-foreground text-sm break-words'
const submit='bg-primary text-primary-foreground rounded-md px-4 py-2 font-semibold disabled:opacity-50'

export function ProgressPanel({id,onSaved}:{id:string;onSaved?:()=>Promise<void>}) {
  const h=useHistory(id,onSaved)
  const s=h.data
  const [open,toggle]=useState(!!onSaved)
  const [form,setForm]=useState('')
  const [limit,more]=useState(6)
  const [start,setStart]=useState('')
  const [end,setEnd]=useState('')
  const [reason,setReason]=useState('')
  const cancel=()=>{setForm('');setStart('');setEnd('');setReason('')}
  return <section className={onSaved?'space-y-3 border-t pt-3':panel}>
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-bold text-base flex items-center gap-2"><CalendarDays className="size-5 text-primary"/>Frequência</h2>
      <button className="p-2" aria-label="Atualizar frequência" title="Atualizar frequência" disabled={h.busy} onClick={()=>{cancel();h.refresh()}}><RefreshCw className="size-4"/></button>
    </div>
    {h.error && <p role="alert" className="text-destructive">{h.error}</p>}
    {h.message && <p role="status">{h.message}</p>}
    {!s && !h.error && <p>Consultando frequência…</p>}
    {s && <>
      <p className="text-lg font-semibold">{status(s)}</p>
      {s.lastTraining && <p className="text-muted-foreground">Último treino: {date(s.lastTraining)}</p>}
      {warning(s) && <p className={'border-l-4 pl-3 '+(s.stage>=40 || s.review?'border-primary':'border-amber-500')}>{warning(s)}</p>}
      {s.awaitingReport && <p>Relatório pendente{s.coveredThrough?' · Confirmado até '+date(s.coveredThrough):''}</p>}
      {onSaved && <button className={link} disabled={h.busy} onClick={()=>{cancel();setForm('leave')}}>Registrar afastamento</button>}
      {form==='leave' && <form className="grid gap-3 sm:grid-cols-2" onSubmit={async ev=>{
        ev.preventDefault()
        if(window.confirm('Registrar afastamento de '+date(start)+' a '+date(end)+'?') && await h.save({action:'leave',start,end})) cancel()
      }}>
        <label>Início<input required className={field} type="date" onChange={e=>setStart(e.target.value)} value={start}/></label>
        <label>Fim<input required className={field} type="date" min={start} onChange={e=>setEnd(e.target.value)} value={end}/></label>
        <button className={submit} disabled={h.busy}>Salvar afastamento</button>
        <button type="button" className={link} disabled={h.busy} onClick={cancel}>Cancelar</button>
      </form>}
      <button className={link+' flex items-center gap-2'} aria-expanded={open} onClick={()=>toggle(!open)}>Histórico ({s.events.length})<ChevronDown className={'size-4 '+(open?'rotate-180':'')}/></button>
      {open && !s.events.length && <p>Nenhuma movimentação registrada.</p>}
      {open && s.events.slice(0,limit).map(e=><div className="border-t pt-3 space-y-1" key={e.id}>
        <div className="flex flex-wrap justify-between gap-1"><strong>{movement(e).title}{h.reversed.has(e.id)?' · Revertido':''}</strong><span className="text-muted-foreground">{date(e.day)}</span></div>
        <p>{movement(e).detail}</p>
        {onSaved && e.reason && <p>Nota interna: {e.reason}</p>}
        {onSaved && h.latest===e && (form!==e.id?<button className={link} disabled={h.busy} onClick={()=>{cancel();setForm(e.id)}}>Reverter movimento</button>:
          <form className="space-y-2" onSubmit={async ev=>{
            ev.preventDefault()
            if(window.confirm('Reverter '+movement(e).title+' de '+date(e.day)+'? As aulas posteriores serão mantidas.') && await h.save({action:'reverse',eventId:e.id,reason:reason.trim()})) cancel()
          }}>
            <label className="grid gap-1">Justificativa interna<textarea required maxLength={500} className={field} value={reason} onChange={ev=>setReason(ev.target.value)}/></label>
            <div className="flex flex-wrap gap-4"><button className={submit} disabled={!reason.trim()||h.busy}>Confirmar reversão</button><button type="button" className={link} disabled={h.busy} onClick={cancel}>Cancelar</button></div>
          </form>)}
      </div>)}
      {open && limit<s.events.length && <button className={link} onClick={()=>more(limit+6)}>Ver mais</button>}
    </>}
  </section>
}

export function ProgressRoster({students,reload}:{students:Student[];reload:()=>Promise<void>}) {
  const [open,toggle]=useState(false)
  const [id,select]=useState('')
  const r=useRoster(students,open)
  const student=students.find(s=>s.id===id)
  return <section className={panel}>
    <button className="w-full flex justify-between items-center text-base font-bold text-left" aria-expanded={open} onClick={()=>{toggle(!open);select('')}}>Acompanhamento de frequência<ChevronDown className={'size-5 shrink-0 '+(open?'rotate-180':'')}/></button>
    {open && (student?<><button className={link} onClick={()=>select('')}>Voltar à lista</button>
      <p className="font-semibold">{student.full_name} · {student.cycle_classes} aulas no ciclo</p>
      <ProgressPanel key={student.id} id={student.id} onSaved={reload}/></>:<>
      <div className="grid gap-2 sm:grid-cols-3">
        <input className={field} aria-label="Nome do aluno" placeholder="Buscar aluno" value={r.query} onChange={e=>r.search(e.target.value)}/>
        <select className={field} aria-label="Faixa" value={r.belt} onChange={e=>r.byBelt(e.target.value)}><option value="">Todas as faixas</option>{Object.entries(belts).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
        <select className={field} aria-label="Situação" value={r.filter} onChange={e=>r.byStatus(e.target.value)}>{filters.map(f=><option key={f}>{f}</option>)}</select>
      </div>
      {r.failed?<button className={link} onClick={r.refresh}>Falha na consulta. Tentar novamente</button>:!r.data?<p>Consultando turma…</p>:<>
        <p>{r.total} {r.total===1?'aluno encontrado':'alunos encontrados'}</p>
        {r.rows.map(s=>{
          const d=r.data?.[s.id]
          return <button key={s.id} className="flex w-full items-center justify-between gap-2 border-t pt-3 text-left hover:text-primary" onClick={()=>select(s.id)}>
            <span className="min-w-0"><strong>{s.full_name}</strong> · {belts[s.belt]}<br/>{d?status(d):'Sem dados'}{d?.review?' · Em revisão':''}{d?.penalized?' · Com desconto registrado':''}</span><ChevronRight className="size-4 shrink-0"/>
          </button>
        })}
        {r.last>0 && <div className="flex items-center justify-between"><button aria-label="Anterior" className={link} disabled={!r.current} onClick={()=>r.setPage(r.current-1)}><ChevronLeft/></button>{r.current+1} / {r.last+1}<button aria-label="Próxima" className={link} disabled={r.current===r.last} onClick={()=>r.setPage(r.current+1)}><ChevronRight/></button></div>}
      </>}
    </>)}
  </section>
}
