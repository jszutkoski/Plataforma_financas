/**
 * Cópia automática dos dois bancos. Uma pasta por dia (AAAA-MM-DD) com financas.db e patrimonio.db, gravada
 * com `VACUUM INTO` (consistente com o app aberto), conferida e só então posta no lugar.
 * Sem Electron aqui: quem chama informa os caminhos, e os testes usam pastas temporárias.
 */
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DIAS_ENTRE_COPIAS = 7
/** ficam as 8 mais recentes e, antes delas, a primeira de cada mês por mais 12 meses */
const RECENTES = 8, MENSAIS = 12
const BANCOS = [{ arquivo: 'financas.db', tabela: 'lancamentos' }, { arquivo: 'patrimonio.db', tabela: 'investimentos' }] as const
const NOME = /^\d{4}-\d{2}-\d{2}$/
/** nome da subpasta criada dentro da pasta escolhida */
const SUBPASTA = 'Finanças - cópias'

export interface Caminhos { userData: string; dados: string }
interface Config { ativo: boolean; pasta: string | null; erro: string | null }
export interface EstadoCopias { ativo: boolean; pasta: string; escolhida: boolean; copias: { nome: string; bytes: number }[]; erro: string | null; atrasada: boolean }

const arqConfig = (c: Caminhos) => path.join(c.userData, 'copias.json')
const arqRestaurar = (c: Caminhos) => path.join(c.userData, 'restaurar.json')
const sql = (s: string) => s.replace(/'/g, "''")
const msg = (e: unknown) => (e as Error).message ?? String(e)

function lerConfig(c: Caminhos): Config {
  const padrao: Config = { ativo: true, pasta: null, erro: null }
  try { return { ...padrao, ...(JSON.parse(fs.readFileSync(arqConfig(c), 'utf8')) as Partial<Config>) } } catch { return padrao }
}
function gravarConfig(c: Caminhos, m: Partial<Config>) {
  const temp = `${arqConfig(c)}.tmp`
  fs.writeFileSync(temp, JSON.stringify({ ...lerConfig(c), ...m }, null, 1))
  fs.renameSync(temp, arqConfig(c))
}

const destino = (c: Caminhos) => { const p = lerConfig(c).pasta; return p ? path.join(p, SUBPASTA) : path.join(c.dados, 'backups', 'automatico') }

export const dataLocal = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)

/** Só conta como cópia a pasta com nome de data e os dois bancos dentro. Da mais recente para a mais antiga. */
function listar(dir: string): { nome: string; bytes: number }[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((n) => NOME.test(n) && BANCOS.every((b) => fs.existsSync(path.join(dir, n, b.arquivo)))).sort().reverse()
    .map((nome) => ({ nome, bytes: BANCOS.reduce((s, b) => s + fs.statSync(path.join(dir, nome, b.arquivo)).size, 0) }))
}

/** Quais cópias já podem sair. Função pura; recebe os nomes em qualquer ordem. */
export function descartar(nomes: string[]): string[] {
  const n = [...nomes].sort().reverse(), antigas = n.slice(RECENTES)
  const primeira = new Map<string, string>()
  for (const x of antigas) primeira.set(x.slice(0, 7), x) // a última a entrar é a mais antiga do mês
  const mensais = new Set([...primeira.values()].slice(0, MENSAIS))
  return antigas.filter((x) => !mensais.has(x))
}

/** Abre a cópia e confere integridade e tabela principal. */
function conferir(arquivo: string, tabela: string) {
  const db = new DatabaseSync(arquivo, { readOnly: true })
  try {
    const r = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }
    if (r.integrity_check !== 'ok') throw new Error(`${path.basename(arquivo)} está danificado.`)
    db.prepare(`SELECT COUNT(*) FROM ${tabela}`).get()
  } finally { db.close() }
}

/** Apaga só os arquivos que este módulo cria; se houver algo a mais na pasta, ela fica. */
function apagarCopia(dir: string) {
  for (const b of BANCOS) for (const s of ['', '-wal', '-shm', '-journal']) fs.rmSync(path.join(dir, b.arquivo + s), { force: true })
  if (fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir)
}

function gravarCopia(c: Caminhos, dir: string) {
  const temp = `${dir}.incompleta`
  apagarCopia(temp)
  fs.mkdirSync(temp, { recursive: true })
  try {
    for (const b of BANCOS) {
      const db = new DatabaseSync(path.join(c.dados, b.arquivo), { readOnly: true })
      try { db.exec('PRAGMA busy_timeout = 5000'); db.exec(`VACUUM INTO '${sql(path.join(temp, b.arquivo))}'`) } finally { db.close() }
      conferir(path.join(temp, b.arquivo), b.tabela)
    }
    apagarCopia(dir)
    fs.renameSync(temp, dir)
  } catch (e) { apagarCopia(temp); throw e }
}

export function copiar(c: Caminhos, hoje = dataLocal(new Date())): EstadoCopias {
  try {
    const { pasta } = lerConfig(c), dir = destino(c)
    // pasta escolhida que sumiu (disco removido, Dropbox desligado): avisa em vez de criar outra no lugar
    if (pasta && !fs.existsSync(pasta)) throw new Error(`A pasta ${pasta} não foi encontrada.`)
    gravarCopia(c, path.join(dir, hoje))
    for (const n of descartar(listar(dir).map((x) => x.nome))) apagarCopia(path.join(dir, n))
    gravarConfig(c, { erro: null })
  } catch (e) { gravarConfig(c, { erro: msg(e) }); throw e }
  return estado(c, hoje)
}

export function estado(c: Caminhos, hoje = dataLocal(new Date())): EstadoCopias {
  const cfg = lerConfig(c), dir = destino(c)
  let copias: EstadoCopias['copias'] = [], erro = cfg.erro
  try { copias = listar(dir) } catch (e) { erro = msg(e) }
  const atrasada = cfg.ativo && (!!erro || !copias.length || diasEntre(copias[0].nome, hoje) >= DIAS_ENTRE_COPIAS * 2)
  return { ativo: cfg.ativo, pasta: dir, escolhida: !!cfg.pasta, copias, erro, atrasada }
}

/** Chamada ao abrir e de hora em hora: copia se já passou uma semana. Nunca interrompe o app. */
export function copiarSePreciso(c: Caminhos, hoje = dataLocal(new Date())): boolean {
  try {
    if (!lerConfig(c).ativo) return false
    const [ultima] = listar(destino(c))
    // data futura (relógio errado) não pode suspender as cópias
    if (ultima && Math.abs(diasEntre(ultima.nome, hoje)) < DIAS_ENTRE_COPIAS) return false
    copiar(c, hoje)
    return true
  } catch (e) { console.error('[cópia automática]', e); return false }
}

export function configurar(c: Caminhos, m: { ativo?: boolean; pasta?: string | null }): EstadoCopias {
  gravarConfig(c, { ...(m.ativo != null && { ativo: m.ativo }), ...(m.pasta !== undefined && { pasta: m.pasta }), erro: null })
  if (lerConfig(c).ativo && !listar(destino(c)).length) return copiar(c)
  return estado(c)
}

/**
 * Restaurar troca os arquivos dos bancos, que estão abertos: aqui só se confere a cópia, se guarda o estado atual
 * e se deixa o pedido anotado. A troca acontece em `aplicarRestauracao`, na próxima partida.
 */
export function pedirRestauracao(c: Caminhos, nome: string): { guardado: string } {
  const dir = path.join(destino(c), nome)
  if (!NOME.test(nome) || !fs.existsSync(dir)) throw new Error('Cópia não encontrada.')
  for (const b of BANCOS) conferir(path.join(dir, b.arquivo), b.tabela)
  const guardado = path.join(c.dados, 'backups', `antes-de-restaurar-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  gravarCopia(c, guardado)
  fs.writeFileSync(arqRestaurar(c), JSON.stringify({ origem: dir }))
  return { guardado }
}

/** Antes de abrir os bancos. O pedido é retirado primeiro: uma falha não se repete a cada partida. */
export function aplicarRestauracao(c: Caminhos): boolean {
  if (!fs.existsSync(arqRestaurar(c))) return false
  const { origem } = JSON.parse(fs.readFileSync(arqRestaurar(c), 'utf8')) as { origem: string }
  fs.rmSync(arqRestaurar(c))
  const novo = (a: string) => path.join(c.dados, `${a}.restaurando`)
  try {
    for (const b of BANCOS) { fs.copyFileSync(path.join(origem, b.arquivo), novo(b.arquivo)); conferir(novo(b.arquivo), b.tabela) }
  } catch (e) { for (const b of BANCOS) fs.rmSync(novo(b.arquivo), { force: true }); throw e }
  for (const b of BANCOS) {
    for (const s of ['-wal', '-shm']) { fs.rmSync(path.join(c.dados, b.arquivo + s), { force: true }); fs.rmSync(novo(b.arquivo) + s, { force: true }) }
    fs.renameSync(novo(b.arquivo), path.join(c.dados, b.arquivo))
  }
  return true
}
