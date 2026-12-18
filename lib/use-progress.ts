import { useEffect, useRef, useState } from 'react'
import { BELT_NAMES_PT } from '@/lib/domain/belts'

async function apiRequest<T>(path:string, options?:{method:'POST';body:unknown}):Promise<T> {
  const response=await fetch(path,{signal:AbortSignal.timeout(20000),cache:'no-store', method:options?.method,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(options?.body)})
  if(!response.ok) throw new Error('Falha na consulta')
  return response.json()
}

export const belts = BELT_NAMES_PT
export type Student = { id: string; full_name: string | null; belt: keyof typeof belts; cycle_classes: number }
export const filters = ['Todos', 'Em risco', 'Penalizados', 'Afastados', 'Em revisão', 'Relatório pendente', 'Sem treino'] as const
type State = {
  eligible: boolean; penalized: boolean; activation: string | null; absenceDays: number | null
  lastTraining: string | null; coveredThrough: string | null; pausedUntil: string | null
  review: boolean; awaitingReport: boolean; stage: number
}
const names = { grade:'Grau concedido', belt:'Troca de faixa', absence45:'Redução por 45 dias', absence60:'Zeramento por 60 dias', leave:'Afastamento', reversal:'Reversão', adjustment:'Ajuste de aulas' }
export type Movement = {
  id:string; day:string; kind:keyof typeof names; before:number; after:number
  reason?:string; start:string; end:string; reverses:string | null
  fromBelt:Student['belt']; toBelt:Student['belt']; fromDegree:number; toDegree:number
}
type History = State & { events: Movement[] }
type Command = {action:'leave'; start:string; end:string} | {action:'reverse'; eventId:string; reason:string}
export const date = (iso:string) => iso.split('-').reverse().join('/')
export const fold = (value:string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
export function status(s:State) {
  if (s.pausedUntil) return 'Afastado até '+date(s.pausedUntil)
  if (!s.eligible) return 'Faixa preta · isenta'
  if (!s.lastTraining) return 'Sem treino registrado'
  if (s.absenceDays == null) return 'Contagem inativa'
  return s.absenceDays===0 ? 'Hoje é o dia inicial' : s.absenceDays+' dia'+(s.absenceDays===1?'':'s')+' sem treino'
}
export function warning(s:State) {
  if (s.review) return 'Frequência em revisão. Confirme os registros com a academia.'
  if (s.stage===60) return 'Marco de 60 dias: o ciclo é zerado após a confirmação da ausência.'
  if (s.stage===45) return 'Marco de 45 dias: redução de metade do ciclo após confirmação. Aos 60 dias, o ciclo é zerado.'
  if (s.stage>=30) {
    const left=45-Number(s.absenceDays)
    return (left===1?'Falta 1 dia':'Faltam '+left+' dias')+' para a redução de metade do ciclo.'
  }
  return ''
}
export function movement(e:Movement) {
  const rank = e.fromBelt!==e.toBelt || e.fromDegree!==e.toDegree
  const detail = e.kind==='leave' ? date(e.start)+' a '+date(e.end) :
    (rank ? belts[e.fromBelt]+' '+e.fromDegree+'º → '+belts[e.toBelt]+' '+e.toDegree+'º · ' : '')+
    'Ciclo: '+e.before+' → '+e.after+(e.after<e.before?' (−'+(e.before-e.after)+')':'')
  return {title:names[e.kind],detail}
}
export function useRoster(students:Student[], open:boolean) {
  const [query,setQuery]=useState('')
  const [belt,setBelt]=useState('')
  const [filter,setFilter]=useState('Todos')
  const [page,setPage]=useState(0)
  const [revision,setRevision]=useState(0)
  const [data,setData]=useState<Record<string,State>>()
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    if(!open) return
    let active=true
    setFailed(false)
    setData(undefined)
    apiRequest<Record<string,State>>('/api/admin/absences').then(value=>{
      if(active) setData(value)
    }).catch(()=>{if(active) setFailed(true)})
    return ()=>{active=false}
  },[open,students,revision])
  const matches=students.filter(student=>{
    const s=data?.[student.id]
    if ((belt && student.belt!==belt) || !fold(student.full_name||'Aluno').includes(fold(query))) return false
    switch(filter) {
      case 'Em risco':return s && s.stage>=30 && s.stage<60
      case 'Penalizados':return s?.penalized
      case 'Afastados':return s?.pausedUntil
      case 'Em revisão':return s?.review
      case 'Relatório pendente':return s?.awaitingReport
      case 'Sem treino':return s && !s.lastTraining
      default:return true
    }
  })
  const limit=8
  const last=Math.max(0,Math.ceil(matches.length/limit)-1)
  const current=Math.min(page,last)
  return {data,failed,query,belt,filter,current,last,total:matches.length,rows:matches.slice(current*limit,(current+1)*limit),
    setPage,refresh:()=>setRevision(v=>v+1),search:(v:string)=>{setQuery(v);setPage(0)},
    byBelt:(v:string)=>{setBelt(v);setPage(0)},byStatus:(v:string)=>{setFilter(v);setPage(0)}}
}

export function useHistory(id:string,onSaved?:()=>Promise<void>) {
  const path='/api/students/'+id+'/progress'
  const [data,setData]=useState<History>()
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [revision,setRevision]=useState(0)
  const lock=useRef(false)
  useEffect(()=>{
    let active=true
    setData(undefined)
    setError('')
    apiRequest<History>(path).then(value=>{if(active) setData(value)})
      .catch(()=>{if(active) setError('Não foi possível consultar a frequência.')})
    return ()=>{active=false}
  },[path,revision])
  const reversed=new Set(data?.events.map(e=>e.reverses))
  const latest=data?.events.find(e=>!reversed.has(e.id) && ['grade','belt','absence45','absence60'].includes(e.kind))
  const refresh=()=>setRevision(v=>v+1)
  async function save(body:Command) {
    if(lock.current || !onSaved) return false
    lock.current=true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await apiRequest(path,{method:'POST',body})
      setMessage(body.action==='leave'?'Afastamento registrado.':'Reversão registrada.')
      refresh()
      await onSaved().catch(()=>setError('Atualize a lista para conferir o saldo.'))
      return true
    } catch {
      setError('Não foi possível confirmar. Atualize o histórico e confira os dados antes de repetir.')
      return false
    } finally {
      lock.current=false
      setBusy(false)
    }
  }
  return {data,error,message,busy,latest,reversed,refresh,save}
}
