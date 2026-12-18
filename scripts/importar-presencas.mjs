import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const pad = value => String(value).padStart(2, '0')
const clean = value => String(value ?? '').trim().toLowerCase()

function validDay(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0,10) === value
}

function parseDay(value, epoch1904) {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value)
  if (br) return br[3] + '-' + pad(br[2]) + '-' + pad(br[1])
  if (/^\d{4,5}(\.\d+)?$/.test(value)) {
    const epoch = epoch1904 ? '1904-01-01' : '1899-12-30'
    return new Date(Date.parse(epoch) + Math.floor(Number(value))*86400000).toISOString().slice(0,10)
  }
  return value
}

function parseTime(value) {
  if (!value) return '12:00:00'
  if (/^0(\.\d+)?$/.test(value)) {
    const seconds = Math.min(86399,Math.round(Number(value)*86400))
    return new Date(seconds*1000).toISOString().slice(11,19)
  }
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value)
  return match && pad(match[1]) + ':' + match[2] + ':' + (match[3] ?? '00')
}

export function prepare(matrix, epoch1904 = false) {
  const headers = (matrix[0] ?? []).map(clean)
  for (const key of ['tipo','e-mail','data']) {
    if (headers.filter(h => h === key).length !== 1) throw Error('Coluna ausente ou duplicada: '+key)
  }
  const rows = [], invalid = [], seen = new Set()
  let repeated = 0
  matrix.slice(1).forEach((cells, index) => {
    const field = key => clean(cells[headers.indexOf(key)])
    if (field('tipo') !== 'cliente') return
    const email = field('e-mail')
    const day = parseDay(field('data'),epoch1904)
    const time = parseTime(field('hora'))
    const line = index+2
    if (!validDay(day) || !time || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      invalid.push(line)
      return
    }
    const key = email+'|'+day
    if (seen.has(key)) repeated++
    seen.add(key)
    rows.push({line,email,local_time:day+'T'+time})
  })
  const dates = rows.map(r=>r.local_time.slice(0,10)).sort()
  return {rows,invalid,repeated,first:dates[0],last:dates.at(-1)}
}

export function readReport(xlsx, bytes) {
  const book = xlsx.read(bytes,{type:'buffer',cellDates:false})
  const sheet = book.Sheets[book.SheetNames[0]]
  const matrix = xlsx.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:true,raw:true,range:0})
  return {hash:createHash('sha256').update(bytes).digest('hex'), ...prepare(matrix,!!book.Workbook?.WBProps?.date1904)}
}

const project = 'gwagbwoljsugyqhzwxig'
const remoteUrl = 'https://' + project + '.supabase.co'

export async function runImport(report, values, env, createClient) {
  const {hash,rows,invalid,first,last} = report
  const {inicio,fim,aplicar,consultar,projeto} = values
  const confirm = !!values['confirmar-cobertura']
  if (!rows.length || invalid.length || rows.length > 10000) throw Error('Revise o relatório antes da importação.')
  if (!consultar && aplicar === undefined) {
    if (confirm || projeto !== undefined) throw Error('Informe --consultar ou --aplicar.')
    return {offline:true}
  }
  if (!validDay(inicio) || !validDay(fim) || inicio>first || fim<last) throw Error('Confira o período declarado.')
  if (aplicar !== undefined && (consultar || aplicar!==hash)) throw Error('Confirmação inválida. Confira o SHA-256.')
  if (confirm && !aplicar) throw Error('Cobertura exige confirmação do arquivo.')

  // A URL no ambiente nunca é suficiente para selecionar o projeto remoto.
  const url = env.SUPABASE_URL ?? ''
  const remote = projeto !== undefined
  if (remote ? projeto !== project || url !== remoteUrl :
    !/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/?$/.test(url)) {
    throw Error('Destino não autorizado. Confira SUPABASE_URL e --projeto.')
  }
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw Error('Credencial ausente.')
  createClient ??= (await import('@supabase/supabase-js')).createClient
  const client = createClient(new URL(url).origin, key, {
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:(input,options)=>fetch(input,{...options,redirect:'error',signal:AbortSignal.timeout(60000)})},
  })
  async function request(apply) {
    let response
    try {
      response = await client.rpc('import_training',{
        p_hash:hash,p_start:inicio,p_end:fim,p_rows:rows,p_apply:apply,p_confirm:confirm,
      })
    } catch {
      throw Error('Resultado não confirmado. Consulte antes de repetir.')
    }
    const {data,error} = response
    if (error || !data) throw Error('Resultado não confirmado. Consulte antes de repetir. Código: '+(error?.code ?? 'rede'))
    return data
  }
  const preview = await request(false)
  if (!aplicar || (preview.replay && preview.confirmed)) return preview
  if (preview.preview !== true || ((remote || confirm) && preview.canConfirm !== true)) {
    throw Error('Aplicação cancelada. Revise as linhas pendentes com --consultar.')
  }
  return request(true)
}

async function main() {
  const { values, positionals } = parseArgs({allowPositionals:true, options:{
    inicio:{type:'string'}, fim:{type:'string'}, consultar:{type:'boolean'},
    aplicar:{type:'string'}, projeto:{type:'string'}, 'confirmar-cobertura':{type:'boolean'},
  }})
  if (positionals.length !== 1) throw Error('Informe um arquivo XLSX.')
  // Use the operator’s existing spreadsheet dependency, not the web bundle.
  const deps = createRequire(resolve('package.json'))
  const report = readReport(deps('xlsx'),readFileSync(positionals[0]))
  const {hash,rows,invalid,repeated,first,last} = report
  console.log({sha256:hash, validas:rows.length, repetidasNoDia:repeated, diasPorAluno:rows.length-repeated,
    linhasInvalidas:invalid, primeiraData:first, ultimaData:last})
  const data = await runImport(report,values,process.env)
  console.log(data.offline ? 'Simulação local. Nenhuma conexão aberta.' : data)
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(e=>{console.error(e.message);process.exitCode=1})
}
