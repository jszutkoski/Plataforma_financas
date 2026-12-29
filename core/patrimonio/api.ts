/**
 * Operações do app Patrimônio. Mesma lógica das rotas anteriores, sem HTTP.
 * A ponte com o Finanças deixou de ser rede: os dois núcleos vivem no mesmo processo.
 */
import {
  db, DB_PATH, TABELAS, type NomeTabela, listar, obter, salvar, excluir, contar, transacao, getMeta, setMeta,
  gerarBackup, restaurarBackup, registrarAlteracao, newId, copiaDeSeguranca,
} from './db.ts'
import { validar } from './validar.ts'
import { ErroApp, erro, errosDeValidacao } from '../erros.ts'
import * as financas from '../financas/api.ts'
import { DB_PATH as FINANCAS_DB } from '../financas/db.ts'
import type { Aceite, Investimento, Backup, Info, Movimentacao, Posicao, FluxoConsolidado, Fechamento, Conta, Conciliacao } from '../../shared/patrimonio/types.ts'
import { chaveMes, mesSeguinte, MESES_SEM_CONTROLE } from '../../shared/patrimonio/types.ts'
import type { Lancamento } from '../../shared/financas/types.ts'

type Obj = Record<string, unknown>
const NOMES = Object.keys(TABELAS) as NomeTabela[]
const tabela = (p: string): NomeTabela | null => (NOMES.includes(p as NomeTabela) ? (p as NomeTabela) : null)

// ---------------------------------------------------------------- base completa (uma chamada; a interface calcula o resto)
export function base() {
  const b: Obj = {}
  for (const n of NOMES) b[n] = listar(n)
  return b
}

export function info(): Info {
  const contagens: Record<string, number> = {}
  for (const n of NOMES) contagens[n] = contar(n)
  return { banco: DB_PATH, criadoEm: getMeta('criado_em'), contagens, financas: { disponivel: true, caminho: FINANCAS_DB, api: 'integrado' } }
}

// ---------------------------------------------------------------- CRUD genérico
export function listarTabela({ t }: { t: string }) {
  const n = tabela(t); if (!n) erro('Tabela desconhecida.')
  return listar(n!)
}

/** O histórico de alterações é a trilha de auditoria: só o próprio app escreve nele. */
const somenteLeitura = (n: NomeTabela) => { if (n === 'alteracoes') erro('O histórico de alterações não pode ser editado.') }

/** Referências a outros registros (ativo, conta, dívida, bem) precisam existir. */
const REFERENCIAS: Partial<Record<NomeTabela, [string, NomeTabela, boolean][]>> = {
  posicoes: [['investimentoId', 'investimentos', true]],
  movimentacoes: [['investimentoId', 'investimentos', false], ['contaId', 'contas', false]],
  saldosConta: [['contaId', 'contas', true]],
  saldosDivida: [['dividaId', 'dividas', true]],
  avaliacoesBem: [['bemId', 'bens', true]],
  bens: [['dividaId', 'dividas', false]],
  dividas: [['bemId', 'bens', false]],
}
function validarComReferencias(n: NomeTabela, item: Obj): string[] {
  const e = validar(n, item)
  for (const [campo, alvo] of REFERENCIAS[n] ?? []) {
    const v = item[campo]
    if (v != null && v !== '' && !obter(alvo, String(v))) e.push(`${campo}: registro "${String(v)}" não existe.`)
  }
  return e
}

export function criar({ t, item: bruto }: { t: string; item: Obj }) {
  const n = tabela(t); if (!n) erro('Tabela desconhecida.')
  somenteLeitura(n!)
  const item = normalizar(n!, bruto)
  const erros = validarComReferencias(n!, item)
  if (erros.length) errosDeValidacao(erros)
  try {
    return salvar(n!, { ...item, id: item.id || newId(prefixo(n!)) })
  } catch (e) { return erro(String((e as Error).message)) }
}

/** Atualização; `motivo` registra a alteração no histórico com os períodos afetados. */
export function atualizar({ t, id, item: corpoBruto }: { t: string; id: string; item: Obj & { motivo?: string } }) {
  const n = tabela(t); if (!n) erro('Tabela desconhecida.')
  const atual = obter<Obj>(n!, id)
  if (!atual) erro('Registro não encontrado.')
  somenteLeitura(n!)
  const { motivo, ...corpo } = corpoBruto
  const item = normalizar(n!, { ...atual, ...corpo, id })
  const erros = validarComReferencias(n!, item)
  if (erros.length) errosDeValidacao(erros)
  try {
    return transacao(() => {
      if (n === 'movimentacoes') refletirNoFinancas(atual as unknown as Movimentacao, item as unknown as Movimentacao)
      const r = salvar<Obj>(n!, item)
      // salvar sem mudar nada não é uma correção: fica fora do histórico
      if (iguais(atual!, r)) return r
      if (motivo || periodoDe(atual!) || periodoDe(item)) {
        const periodos = [...new Set([periodoDe(atual!), periodoDe(item)].filter((x): x is string => !!x))]
        registrarAlteracao({ entidade: n!, entidadeId: id, descricao: `Edição de ${n}`, antes: atual!, depois: r, motivo: (motivo as string) ?? null, periodosAfetados: periodos })
      }
      return r
    })
  } catch (e) { return erro(String((e as Error).message)) }
}

/**
 * Uma movimentação enviada ao Finanças tem lá um lançamento de caixa criado a partir dela (origem
 * "patrimonio:<id>"). Ao excluir a movimentação, esse lançamento sai junto — senão ficaria um aporte
 * sem movimentação, e registrar de novo criaria um segundo. Lançamentos digitados no Finanças não são tocados.
 */
function removerLancamentoDoFinancas(m: Movimentacao) {
  if (!m.financasId) return
  const l = (financas.lancamentos() as Lancamento[]).find((x) => x.id === m.financasId)
  if (l && l.origem === `patrimonio:${m.id}`) financas.semAviso(() => financas.excluirLancamento({ id: l.id }))
}

/** Movimentação que veio do Finanças só muda por lá: apagada aqui, ela voltaria no próximo lançamento. */
function recusarSeVemDoFinancas(m: Movimentacao | null) {
  if (m?.financasId && m.origem === `financas:${m.financasId}`) erro('Esta movimentação vem de um lançamento do Finanças. Altere ou exclua o lançamento lá, e ela acompanha.')
}

export function remover({ t, id, motivo }: { t: string; id: string; motivo?: string }) {
  const n = tabela(t); if (!n) erro('Tabela desconhecida.')
  somenteLeitura(n!)
  const atual = obter<Obj>(n!, id)
  if (!atual) erro('Registro não encontrado.')
  if (n === 'movimentacoes') recusarSeVemDoFinancas(atual as unknown as Movimentacao)
  transacao(() => {
    if (n === 'investimentos') {
      for (const p of listar<Posicao>('posicoes', 'investimento_id = ?', [id])) excluir('posicoes', p.id)
      for (const m of listar<Movimentacao>('movimentacoes', 'investimento_id = ?', [id])) excluir('movimentacoes', m.id)
    }
    if (n === 'bens') for (const a of listar<Obj>('avaliacoesBem', 'bem_id = ?', [id])) excluir('avaliacoesBem', a.id as string)
    if (n === 'dividas') for (const a of listar<Obj>('saldosDivida', 'divida_id = ?', [id])) excluir('saldosDivida', a.id as string)
    if (n === 'contas') for (const a of listar<Obj>('saldosConta', 'conta_id = ?', [id])) excluir('saldosConta', a.id as string)
    if (n === 'movimentacoes') removerLancamentoDoFinancas(atual as unknown as Movimentacao)
    excluir(n!, id)
    registrarAlteracao({ entidade: n!, entidadeId: id, descricao: `Exclusão de ${n}`, antes: atual!, depois: null, motivo: motivo ?? null, periodosAfetados: [periodoDe(atual!)].filter((x): x is string => !!x) })
  })
  return { ok: true as const }
}

/**
 * Mudança de valor, data ou sentido numa movimentação já ligada ao Finanças. Se o lançamento nasceu dela, ele
 * acompanha; se foi digitado lá, a mudança tem de ser feita lá (senão a próxima sincronização a desfaria).
 */
function refletirNoFinancas(antes: Movimentacao | null, m: Movimentacao) {
  if (!antes?.financasId || m.valor == null || !m.data) return
  if (antes.valor === m.valor && antes.data === m.data && ENTRADAS.includes(antes.tipo) === ENTRADAS.includes(m.tipo)) return
  const l = (financas.lancamentos() as Lancamento[]).find((x) => x.id === antes.financasId)
  if (!l) return
  if (l.origem !== `patrimonio:${m.id}`) erro('Esta movimentação está ligada a um lançamento do Finanças. Altere o lançamento lá, e ela acompanha.')
  financas.semAviso(() => financas.atualizarLanc({ id: l.id, input: { ...l, valor: m.valor!, data: m.data!, ano: undefined, mes: undefined, tipo: ENTRADAS.includes(m.tipo) ? 'investimento' : 'resgate' } }))
}

function iguais(a: Obj, b: Obj): boolean {
  const limpo = ({ criadoEm: _c, atualizadoEm: _a, ...o }: Obj) => JSON.stringify(Object.entries(o).sort(([x], [y]) => x.localeCompare(y)))
  return limpo(a) === limpo(b)
}

function prefixo(t: NomeTabela): string {
  return ({ investimentos: 'inv', posicoes: 'pos', posicoesConsolidadas: 'pc', movimentacoes: 'mov', fluxosConsolidados: 'fc', contas: 'cta', saldosConta: 'sc', bens: 'bem', avaliacoesBem: 'av', dividas: 'div', saldosDivida: 'sd', fechamentos: 'fech', alteracoes: 'alt', pendencias: 'pend', aceites: 'ace' } as Record<string, string>)[t] ?? 'x'
}
function periodoDe(o: Obj | null): string | null {
  if (!o) return null
  if (typeof o.ano === 'number' && typeof o.mes === 'number') return chaveMes(o.ano, o.mes)
  if (typeof o.data === 'string' && o.data.length >= 7) return o.data.slice(0, 7)
  return null
}
/** Deriva ano/mês da data quando faltam; ids determinísticos para posições e fluxos (uma por mês). */
function normalizar(t: NomeTabela, o: Obj): Obj {
  const item = { ...o }
  if (typeof item.data === 'string' && item.data && (item.ano == null || item.mes == null) && t !== 'movimentacoes') { item.ano = Number(item.data.slice(0, 4)); item.mes = Number(item.data.slice(5, 7)) }
  if (t === 'movimentacoes') {
    if (typeof item.data === 'string' && item.data) { item.ano = Number(item.data.slice(0, 4)); item.mes = Number(item.data.slice(5, 7)) }
    if (!item.data && (item.ano == null || item.mes == null)) item.situacao = 'pendente'
    if (item.origemRecurso == null) item.origemRecurso = 'nao_informado'
    if (item.situacao == null) item.situacao = 'confirmada'
  }
  if (t === 'posicoes' && !item.id && item.investimentoId && item.ano && item.mes) item.id = `pos-${item.investimentoId}-${item.ano}-${String(item.mes).padStart(2, '0')}`
  if (t === 'posicoesConsolidadas' && !item.id && item.ano && item.mes) item.id = `pc-${item.ano}-${String(item.mes).padStart(2, '0')}-${item.escopo}${item.categoria ? '-' + item.categoria : ''}`
  if (t === 'fluxosConsolidados' && !item.id && item.ano && item.mes) item.id = `fc-${item.ano}-${String(item.mes).padStart(2, '0')}`
  if (t === 'fechamentos' && !item.id && item.ano && item.mes) item.id = `fech-${item.ano}-${String(item.mes).padStart(2, '0')}`
  if (t === 'saldosConta' && !item.id && item.contaId && item.ano && item.mes) item.id = `sc-${item.contaId}-${item.ano}-${String(item.mes).padStart(2, '0')}`
  if (t === 'investimentos' && !Array.isArray(item.nomesOriginais)) item.nomesOriginais = []
  if (t === 'fluxosConsolidados' && !Array.isArray(item.financasIds)) item.financasIds = []
  for (const k of Object.keys(item)) if (item[k] === '') item[k] = null
  return item
}

// ---------------------------------------------------------------- fechamento mensal ("Atualizar mês")
interface FechamentoCorpo {
  ano: number; mes: number; status: 'rascunho' | 'confirmado'; movimentacoesConfirmadas: boolean; observacoes: string | null
  posicoes: Partial<Posicao>[]; movimentacoes: Partial<Movimentacao>[]; excluirMovimentacoes?: string[]; investimentosNovos?: Obj[]; encerrar?: { investimentoId: string; data: string }[]
  fluxo?: Partial<FluxoConsolidado> | null; motivo?: string | null
  /** total da carteira informado na tela: saldo null remove um total manual existente; ausente = sem mudança */
  totalCarteira?: { saldo: number | null } | null
  saldosConta?: { contaId: string; saldo: number }[]
  saldosDivida?: { dividaId: string; saldo: number }[]
}
const reais = (v: number) => `${v < 0 ? '−' : ''}R$ ${Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Aplicações − resgates com dinheiro de conta registrados no mês; null quando não há nenhum. */
function liquidoExterno(ano: number, mes: number): number | null {
  const ms = listar<Movimentacao>('movimentacoes', 'ano = ? AND mes = ?', [ano, mes]).filter((m) => m.situacao !== 'pendente' && m.origemRecurso === 'externo' && m.valor != null && [...ENTRADAS, ...SAIDAS].includes(m.tipo))
  return ms.length ? r2c(ms.reduce((s, m) => s + (ENTRADAS.includes(m.tipo) ? m.valor! : -m.valor!), 0)) : null
}

/**
 * Grava só o que foi informado e preserva o resto do mês (ajuste, Ibovespa, resultado importado, vínculo com
 * o Finanças). Antes, salvar de novo um mês apagava esses campos.
 */
function salvarFluxo(ano: number, mes: number, novo: Partial<FluxoConsolidado>) {
  const id = `fc-${ano}-${String(mes).padStart(2, '0')}`
  const ex = obter<FluxoConsolidado>('fluxosConsolidados', id)
  const informado = Object.fromEntries(Object.entries(novo).filter(([, v]) => v !== undefined)) as Partial<FluxoConsolidado>
  const mudouAporte = 'aportesLiquidos' in informado && (informado.aportesLiquidos ?? null) !== (ex?.aportesLiquidos ?? null)
  const it: Obj = { ...(ex ?? {}), ...informado, id, ano, mes }
  if (ex && !mudouAporte) { it.origem = ex.origem; it.origemArquivo = ex.origemArquivo; it.financasIds = ex.financasIds; it.observacoes = ex.observacoes }
  else { it.origem = informado.origem ?? 'manual'; it.financasIds = informado.financasIds ?? [] }
  const vazio = (['aportesLiquidos', 'proventos', 'resultadoInformado', 'retornoInformado', 'ibov', 'ajuste'] as const).every((k) => it[k] == null)
  if (vazio) { if (ex) excluir('fluxosConsolidados', id); return }
  salvar('fluxosConsolidados', normalizar('fluxosConsolidados', it))
}

const ultimoDiaDoMes = (ano: number, mes: number) => `${chaveMes(ano, mes)}-${String(new Date(ano, mes, 0).getDate()).padStart(2, '0')}`

/** Fechamento do mês num único passo: ou tudo é gravado, ou nada (inclusive com erro de validação em uma linha). */
export function fechamento(c: FechamentoCorpo) {
  if (!c.ano || !c.mes) erro('Informe ano e mês.')
  const erros: string[] = []
  try {
    const r = transacao(() => {
      for (const inv of c.investimentosNovos ?? []) { const it = normalizar('investimentos', inv); const e = validar('investimentos', it); if (e.length) { erros.push(...e); continue } salvar('investimentos', { ...it, id: it.id || newId('inv') }) }
      const anterior = obter<Fechamento>('fechamentos', `fech-${c.ano}-${String(c.mes).padStart(2, '0')}`)
      let nPos = 0, nMov = 0
      for (const p of c.posicoes) {
        const it = normalizar('posicoes', { ...p, ano: c.ano, mes: c.mes, situacao: p.situacao ?? (c.status === 'confirmado' ? 'confirmada' : 'informada') })
        if (it.saldo == null && it.quantidade == null) { // linha vazia: remove posição existente pendente
          const ex = obter<Posicao>('posicoes', it.id as string)
          if (ex && ex.situacao === 'pendente') excluir('posicoes', ex.id)
          continue
        }
        const e = validarComReferencias('posicoes', it); if (e.length) { erros.push(...e); continue }
        const ex = obter<Posicao>('posicoes', it.id as string)
        if (ex && anterior?.status === 'confirmado' && (ex.saldo !== it.saldo || ex.quantidade !== it.quantidade))
          registrarAlteracao({ entidade: 'posicoes', entidadeId: ex.id, descricao: 'Correção de posição em mês já confirmado', antes: ex, depois: it, motivo: c.motivo ?? null, periodosAfetados: [chaveMes(c.ano, c.mes)] })
        salvar('posicoes', it); nPos++
      }
      for (const id of c.excluirMovimentacoes ?? []) { const m = obter<Movimentacao>('movimentacoes', id); recusarSeVemDoFinancas(m); if (m) removerLancamentoDoFinancas(m); excluir('movimentacoes', id) }
      for (const m of c.movimentacoes) {
        const it = normalizar('movimentacoes', { ...m, id: m.id || newId('mov'), origem: m.origem ?? 'manual' })
        const e = validarComReferencias('movimentacoes', it); if (e.length) { erros.push(...e); continue }
        refletirNoFinancas(obter<Movimentacao>('movimentacoes', it.id as string), it as unknown as Movimentacao)
        salvar('movimentacoes', it); nMov++
      }
      for (const enc of c.encerrar ?? []) {
        const inv = obter<Obj>('investimentos', enc.investimentoId)
        if (inv) salvar('investimentos', { ...inv, situacao: 'encerrado', dataEncerramento: enc.data })
      }
      if (c.fluxo) salvarFluxo(c.ano, c.mes, c.fluxo)
      if (c.fluxo?.aportesLiquidos != null) {
        // o mesmo número não pode dizer duas coisas: aporte no total e resgate na linha (ou valores diferentes)
        const liq = liquidoExterno(c.ano, c.mes)
        if (liq != null && Math.abs(liq - c.fluxo.aportesLiquidos) > 0.005) erros.push(`O aporte líquido informado (${reais(c.fluxo.aportesLiquidos)}) não bate com as aplicações e resgates do mês (${reais(liq)}).`)
      }
      const fech = salvar<Fechamento>('fechamentos', { id: `fech-${c.ano}-${String(c.mes).padStart(2, '0')}`, ano: c.ano, mes: c.mes, status: c.status, movimentacoesConfirmadas: !!c.movimentacoesConfirmadas, observacoes: c.observacoes ?? null, confirmadoEm: c.status === 'confirmado' ? new Date().toISOString() : anterior?.confirmadoEm ?? null })
      if (c.status === 'confirmado') {
        // posições informadas passam a confirmadas
        for (const p of listar<Posicao>('posicoes', 'ano = ? AND mes = ? AND situacao = ?', [c.ano, c.mes, 'informada'])) salvar('posicoes', { ...p, situacao: 'confirmada' })
      }
      const situacao = c.status === 'confirmado' ? 'confirmada' : 'informada'
      const fim = ultimoDiaDoMes(c.ano, c.mes)
      if (c.totalCarteira) {
        const idC = `pc-${c.ano}-${String(c.mes).padStart(2, '0')}-carteira`
        const ex = obter<Obj>('posicoesConsolidadas', idC)
        if (c.totalCarteira.saldo == null) { if (ex && ex.origem === 'manual') excluir('posicoesConsolidadas', idC) }
        else {
          const it = { ...(ex ?? { id: idC, ano: c.ano, mes: c.mes, escopo: 'carteira', categoria: null, origem: 'manual' }), saldo: c.totalCarteira.saldo, situacao, dataPosicao: fim }
          const e = validar('posicoesConsolidadas', it); if (e.length) erros.push(...e)
          else {
            if (ex && ex.origem !== 'manual') registrarAlteracao({ entidade: 'posicoesConsolidadas', entidadeId: idC, descricao: 'Total consolidado informado manualmente sobre valor importado', antes: ex, depois: it, motivo: c.motivo ?? null, periodosAfetados: [chaveMes(c.ano, c.mes)] })
            salvar('posicoesConsolidadas', it)
          }
        }
      }
      for (const s of c.saldosConta ?? []) {
        const it = normalizar('saldosConta', { contaId: s.contaId, ano: c.ano, mes: c.mes, data: fim, saldo: s.saldo, situacao, origem: 'manual' })
        const e = validarComReferencias('saldosConta', it); if (e.length) { erros.push(...e); continue }
        salvar('saldosConta', it)
      }
      for (const s of c.saldosDivida ?? []) {
        const ex = listar<Obj>('saldosDivida', 'divida_id = ? AND ano = ? AND mes = ?', [s.dividaId, c.ano, c.mes])[0]
        const it = normalizar('saldosDivida', { ...(ex ?? { dividaId: s.dividaId, data: fim, origem: 'manual' }), saldoDevedor: s.saldo })
        const e = validarComReferencias('saldosDivida', it); if (e.length) { erros.push(...e); continue }
        salvar('saldosDivida', it)
      }
      // qualquer linha inválida desfaz o fechamento inteiro: nada fica gravado pela metade
      if (erros.length) erro(`Nada foi gravado. Corrija: ${[...new Set(erros)].join(' ')}`, { erros })
      return { fechamento: fech, posicoes: nPos, movimentacoes: nMov }
    })
    return { ...r, erros }
  } catch (e) { if (e instanceof ErroApp) throw e; return erro(String((e as Error).message)) }
}

// ---------------------------------------------------------------- importação em lote (CSV/XLSX já interpretados na interface)
/** Insere registros de várias tabelas; ignora os que já existem por id ou pela mesma origem (arquivo + célula/linha). */
export function importar({ origemArquivo, itens }: { origemArquivo: string; itens: Record<string, Obj[]> }) {
  const resultado: Record<string, { criados: number; ignorados: number; rejeitados: { indice: number; erros: string[] }[] }> = {}
  transacao(() => {
    for (const [nome, lista] of Object.entries(itens ?? {})) {
      const t = tabela(nome)
      if (!t) continue
      const r = { criados: 0, ignorados: 0, rejeitados: [] as { indice: number; erros: string[] }[] }
      lista.forEach((raw, i) => {
        const it = normalizar(t, { ...raw, origemArquivo: raw.origemArquivo ?? origemArquivo, origem: raw.origem ?? `importação: ${origemArquivo}` })
        const e = validarComReferencias(t, it); if (e.length) { r.rejeitados.push({ indice: i, erros: e }); return }
        if (it.id && obter(t, it.id as string)) { r.ignorados++; return }
        if (it.origem && it.origemArquivo && db.prepare(`SELECT 1 FROM ${TABELAS[t].nome} WHERE origem = ? AND origem_arquivo = ?`).get(it.origem as string, it.origemArquivo as string)) { r.ignorados++; return }
        salvar(t, { ...it, id: it.id || newId(prefixo(t)) }); r.criados++
      })
      resultado[nome] = r
    }
  })
  return resultado
}

// ---------------------------------------------------------------- dados: backup / restauração / limpeza
export const backup = () => gerarBackup()

export function restaurar({ b, modo = 'substituir' }: { b: Backup; modo: 'substituir' | 'mesclar' }) {
  // substituir apaga tudo: antes, guarda uma cópia do banco atual
  const copia = modo === 'substituir' && b?.versao === 2 ? copiaDeSeguranca('antes-de-restaurar') : null
  try { return { ok: true as const, inseridos: restaurarBackup(b, modo), copia } }
  catch (e) { return erro(String((e as Error).message)) }
}

export function backupArquivo() {
  const dest = copiaDeSeguranca('copia')
  if (!dest) erro('Banco em memória: não há arquivo para copiar.')
  return { ok: true as const, arquivo: dest! }
}

export function limpar({ confirmar }: { confirmar: string }) {
  if (confirmar !== 'APAGAR TUDO') erro('Confirmação inválida.')
  const copia = copiaDeSeguranca('antes-de-apagar')
  transacao(() => { for (const t of Object.values(TABELAS)) db.exec(`DELETE FROM ${t.nome}`) })
  return { ok: true as const, copia }
}

// ---------------------------------------------------------------- integração com o Finanças (mesmo processo)
/** Fluxos de investimento/resgate registrados no Finanças, agrupados por mês. */
export function financasFluxos() {
  const rows = financas.lancamentos().filter((l) => !l.foraDoFluxo && (l.tipo === 'investimento' || l.tipo === 'resgate'))
  const meses = new Map<string, { ano: number; mes: number; investimentos: number; resgates: number; liquido: number; ids: string[]; itens: Obj[] }>()
  for (const r of rows) {
    const k = chaveMes(r.ano, r.mes)
    const m = meses.get(k) ?? { ano: r.ano, mes: r.mes, investimentos: 0, resgates: 0, liquido: 0, ids: [], itens: [] }
    if (r.tipo === 'investimento') m.investimentos += r.valor; else m.resgates += r.valor
    m.liquido = Math.round((m.investimentos - m.resgates) * 100) / 100
    m.ids.push(r.id)
    m.itens.push({ id: r.id, data: r.data, tipo: r.tipo, valor: r.valor, descricao: r.descricao, subcategoria: r.subcategoria, conta: r.conta })
    meses.set(k, m)
  }
  const fluxos = listar<FluxoConsolidado>('fluxosConsolidados')
  const jaImportados = new Set(fluxos.flatMap((x) => x.financasIds))
  const movsLigadas = new Set(listar<Movimentacao>('movimentacoes').map((m) => m.financasId).filter(Boolean))
  // um mês importado do Finanças cujos lançamentos foram todos excluídos lá continua na lista (agora com líquido 0)
  for (const f of fluxos) {
    const k = chaveMes(f.ano, f.mes)
    if (f.origem?.startsWith('financas') && !meses.has(k)) meses.set(k, { ano: f.ano, mes: f.mes, investimentos: 0, resgates: 0, liquido: 0, ids: [], itens: [] })
  }
  const lista = [...meses.values()].sort((a, b) => chaveMes(a.ano, a.mes).localeCompare(chaveMes(b.ano, b.mes))).map((m) => {
    const f = fluxos.find((x) => x.ano === m.ano && x.mes === m.mes)
    // importado do Finanças, mas os lançamentos de lá mudaram depois (valor editado, lançamento novo ou excluído)
    const desatualizado = !!f?.origem?.startsWith('financas') && (Math.abs((f.aportesLiquidos ?? 0) - m.liquido) > 0.005 || f.financasIds.length !== m.ids.length || f.financasIds.some((id) => !m.ids.includes(id)))
    return { ...m, novos: m.ids.filter((id) => !jaImportados.has(id) && !movsLigadas.has(id)).length, desatualizado }
  })
  return { disponivel: true, caminho: FINANCAS_DB, meses: lista }
}

/** Cria/atualiza o fluxo consolidado de um mês a partir dos lançamentos do Finanças (guarda os ids para não repetir). */
export function financasImportarFluxo({ ano, mes, substituir }: { ano: number; mes: number; substituir?: boolean }) {
  const rows = financas.lancamentos().filter((l) => !l.foraDoFluxo && l.ano === ano && l.mes === mes && (l.tipo === 'investimento' || l.tipo === 'resgate'))
  const liquido = Math.round(rows.reduce((s, r) => s + (r.tipo === 'investimento' ? r.valor : -r.valor), 0) * 100) / 100
  const id = `fc-${ano}-${String(mes).padStart(2, '0')}`
  const ex = obter<FluxoConsolidado>('fluxosConsolidados', id)
  if (ex && ex.origem && !ex.origem.startsWith('financas') && ex.aportesLiquidos != null && Math.abs(ex.aportesLiquidos - liquido) > 0.005 && !substituir)
    erro(`Já existe um valor para ${chaveMes(ano, mes)} (${ex.aportesLiquidos}) diferente do Finanças (${liquido}).`, { conflito: true, atual: ex, novo: liquido })
  return salvar<FluxoConsolidado>('fluxosConsolidados', { ...(ex ?? {}), id, ano, mes, aportesLiquidos: liquido, proventos: ex?.proventos ?? null, proventosSituacao: ex?.proventosSituacao ?? null, resultadoExcluiProventos: false, origem: `financas:${rows.length} lançamento(s)`, origemArquivo: 'financas', financasIds: rows.map((r) => r.id), observacoes: 'Aporte líquido importado do Finanças (investimento − resgate do mês).' })
}

/** Contas cadastradas no Finanças (para vincular nomes). */
export function financasContas() {
  return financas.contas().map((c) => ({ id: c.id, nome: c.nome, tipo: c.tipo, ativo: c.ativo ? 1 : 0 }))
}

/** Registra no Finanças o lançamento de caixa correspondente a uma aplicação/resgate com dinheiro externo. */
export function financasLancamento({ movimentacaoId }: { movimentacaoId: string }) {
  const m = obter<Movimentacao>('movimentacoes', movimentacaoId)
  if (!m) erro('Movimentação não encontrada.')
  if (m!.financasId) erro('Esta movimentação já foi registrada no Finanças.', { financasId: m!.financasId })
  if (!m!.data || m!.valor == null) erro('A movimentação precisa ter data e valor.')
  const entrada = ['compra', 'aplicacao'].includes(m!.tipo)
  const saida = ['venda', 'resgate', 'amortizacao'].includes(m!.tipo)
  if (!entrada && !saida) erro('Só aplicações/compras e resgates/vendas geram lançamento de caixa.')
  if (m!.origemRecurso !== 'externo') erro('Só movimentações com dinheiro externo (conta) geram lançamento no fluxo de caixa; reinvestimentos internos não.')
  const inv = m!.investimentoId ? obter<Obj>('investimentos', m!.investimentoId) : null
  const conta = m!.contaId ? obter<Conta>('contas', m!.contaId) : null
  const origem = `patrimonio:${m!.id}`
  const existente = (financas.lancamentos() as Lancamento[]).find((l) => l.origem === origem)
  if (existente) { salvar('movimentacoes', { ...m!, financasId: existente.id }); return { ok: true as const, jaExistia: true, financasId: existente.id } }
  const l = financas.semAviso(() => financas.criarLancamento({
    data: m!.data!, descricao: `${entrada ? 'Aporte' : 'Resgate'} — ${(inv?.nome as string) ?? 'investimento'}`, tipo: entrada ? 'investimento' : 'resgate', valor: m!.valor!,
    grupo: 'Investimentos', categoria: 'Investimentos', subcategoria: categoriaFinancas((inv?.categoria as string) ?? null), conta: conta?.financasNome ?? conta?.nome ?? null,
    formaPagamento: null, parcela: null, totalParcelas: null, observacoes: m!.observacoes, origem, origemArquivo: null, diaConhecido: true, foraDoFluxo: false, ledger: null, recorrenciaId: null, investimentoId: m!.investimentoId,
  }))
  salvar('movimentacoes', { ...m!, financasId: l.id })
  return { ok: true as const, financasId: l.id }
}

// ---------------------------------------------------------------- conciliação Finanças × Patrimônio
const ENTRADAS = ['compra', 'aplicacao']
const SAIDAS = ['venda', 'resgate', 'amortizacao']
const r2c = (v: number) => Math.round(v * 100) / 100

/**
 * Mês a mês, desde o primeiro mês com lançamentos no Finanças: o líquido investido lá (investimento − resgate),
 * o aporte consolidado aqui e as movimentações pagas com dinheiro de conta. Só lê; nada é ajustado sozinho.
 */
export function conciliacao(): Conciliacao {
  const todos = financas.lancamentos() as Lancamento[]
  const fin = todos.filter((l) => !l.foraDoFluxo && (l.tipo === 'investimento' || l.tipo === 'resgate'))
  const movs = listar<Movimentacao>('movimentacoes')
  const fluxos = listar<FluxoConsolidado>('fluxosConsolidados')
  const nomeInv = new Map(listar<{ id: string; nome: string }>('investimentos').map((i) => [i.id, i.nome]))
  const movPorLanc = new Map(movs.filter((m) => m.financasId).map((m) => [m.financasId!, m.id]))
  const externas = movs.filter((m) => m.origemRecurso === 'externo' && [...ENTRADAS, ...SAIDAS].includes(m.tipo) && m.ano && m.mes)
  const inicio = todos.filter((l) => !l.foraDoFluxo).reduce<string | null>((min, l) => { const k = chaveMes(l.ano, l.mes); return !min || k < min ? k : min }, null)
  const inicioIntegracao = getMeta(META_INICIO)
  if (!inicio) return { inicio: null, meses: [], semLancamento: [], semLancamentoAntes: 0, inicioIntegracao, semInvestimento: [] }

  const chaves = new Set<string>()
  for (const l of fin) chaves.add(chaveMes(l.ano, l.mes))
  for (const f of fluxos) if (chaveMes(f.ano, f.mes) >= inicio && f.aportesLiquidos != null) chaves.add(chaveMes(f.ano, f.mes))
  for (const m of externas) if (chaveMes(m.ano!, m.mes!) >= inicio) chaves.add(chaveMes(m.ano!, m.mes!))

  // períodos em que o Finanças não registrava investimentos: nada a comparar ali
  const comItens = [...new Set(fin.map((l) => l.ano * 12 + l.mes))].sort((a, b) => a - b)
  const [ia, im] = inicio.split('-').map(Number)
  const bordas = [ia * 12 + im - 1, ...comItens]
  const semControle = (ano: number, mes: number): boolean => {
    const k = ano * 12 + mes
    const antes = bordas.filter((x) => x < k).at(-1), depois = comItens.find((x) => x > k)
    return antes != null && depois != null && !comItens.includes(k) && depois - antes - 1 >= MESES_SEM_CONTROLE
  }
  const aceites = new Map(listar<Aceite>('aceites').map((a) => [a.chave, a]))

  const itemMov = (m: Movimentacao) => ({ id: m.id, data: m.data, tipo: m.tipo, valor: m.valor ?? 0, entrada: ENTRADAS.includes(m.tipo), investimento: m.investimentoId ? nomeInv.get(m.investimentoId) ?? null : null, financasId: m.financasId })
  const meses = [...chaves].sort().reverse().map((k) => {
    const [ano, mes] = k.split('-').map(Number)
    const itens = fin.filter((l) => l.ano === ano && l.mes === mes).sort((a, b) => a.data.localeCompare(b.data))
      .map((l) => ({ id: l.id, data: l.data, tipo: l.tipo as 'investimento' | 'resgate', valor: l.valor, descricao: l.descricao, conta: l.conta, subcategoria: l.subcategoria, movimentacaoId: movPorLanc.get(l.id) ?? null }))
    const investimentos = r2c(itens.filter((i) => i.tipo === 'investimento').reduce((s, i) => s + i.valor, 0))
    const resgates = r2c(itens.filter((i) => i.tipo === 'resgate').reduce((s, i) => s + i.valor, 0))
    const liquido = r2c(investimentos - resgates)
    const fluxo = fluxos.find((f) => f.ano === ano && f.mes === mes) ?? null
    const movimentacoes = externas.filter((m) => m.ano === ano && m.mes === mes).sort((a, b) => (a.data ?? '').localeCompare(b.data ?? '')).map(itemMov)
    const liquidoMovs = r2c(movimentacoes.reduce((s, m) => s + (m.entrada ? m.valor : -m.valor), 0))
    const aporte = fluxo?.aportesLiquidos ?? (movimentacoes.length ? liquidoMovs : null)
    const importadoDoFinancas = !!fluxo?.origem?.startsWith('financas')
    const desatualizado = importadoDoFinancas && (fluxo!.financasIds.length !== itens.length || fluxo!.financasIds.some((id) => !itens.some((i) => i.id === id)))
    const bruta = aporte == null ? (itens.length ? 'nao_importado' : 'so_patrimonio')
      : Math.abs(aporte - liquido) < 0.005 ? (desatualizado ? 'desatualizado' : 'confere') : itens.length ? 'diferente' : 'so_patrimonio'
    const ac = aceites.get(`conc:${k}`)
    const situacao = bruta === 'confere' ? bruta
      : ac && ac.valorA === liquido && ac.valorB === aporte ? 'aceito'
      : bruta === 'so_patrimonio' && semControle(ano, mes) ? 'sem_controle' : bruta
    return { ano, mes, itens, investimentos, resgates, liquido, aporte, origemAporte: fluxo?.origem ?? null, movimentacoes, liquidoMovs, diferenca: aporte == null ? null : r2c(aporte - liquido), situacao: situacao as Conciliacao['meses'][number]['situacao'] }
  })
  const semLanc = externas.filter((m) => !m.financasId)
  const semLancamento = semLanc.filter((m) => chaveMes(m.ano!, m.mes!) >= inicio).sort((a, b) => (b.data ?? '').localeCompare(a.data ?? '')).map((m) => {
    const it = itemMov(m)
    // lançamento já existente no Finanças com mesmo mês, sentido e valor, ainda sem movimentação: candidato a vincular
    const candidato = fin.find((l) => l.ano === m.ano && l.mes === m.mes && !movPorLanc.has(l.id) && (l.tipo === 'investimento') === it.entrada && Math.abs(l.valor - it.valor) < 0.005)
    return { ...it, candidato: candidato ? { id: candidato.id, data: candidato.data, descricao: candidato.descricao } : null }
  })
  return { inicio, meses, semLancamento, semLancamentoAntes: semLanc.length - semLancamento.length, inicioIntegracao, semInvestimento: aportesSemInvestimento() }
}

/** Cria aqui a movimentação (aplicação ou resgate) de um lançamento de investimento/resgate do Finanças. */
export function criarMovimentacaoDoFinancas({ lancamentoId, investimentoId }: { lancamentoId: string; investimentoId: string }) {
  const l = (financas.lancamentos() as Lancamento[]).find((x) => x.id === lancamentoId)
  if (!l) erro('Lançamento não encontrado no Finanças.')
  if (l!.tipo !== 'investimento' && l!.tipo !== 'resgate') erro('Só lançamentos de investimento ou resgate viram movimentação.')
  const ja = listar<Movimentacao>('movimentacoes').find((m) => m.financasId === l!.id)
  if (ja) erro('Este lançamento já tem movimentação no Patrimônio.', { movimentacaoId: ja.id })
  if (!obter('investimentos', investimentoId)) erro('Escolha o investimento.')
  const conta = l!.conta ? listar<Conta>('contas').find((c) => c.financasNome === l!.conta || c.nome === l!.conta) : null
  return criar({ t: 'movimentacoes', item: {
    investimentoId, tipo: l!.tipo === 'investimento' ? 'aplicacao' : 'resgate', data: l!.data, valor: l!.valor, quantidade: null, preco: null, taxas: null, irrf: null,
    origemRecurso: 'externo', contaId: conta?.id ?? null, foraDaPosicao: false, observacoes: l!.descricao, origem: `financas:${l!.id}`, origemArquivo: null, situacao: 'confirmada', financasId: l!.id,
  } })
}

/** Liga uma movimentação a um lançamento que já existe no Finanças (sem criar nada novo). */
export function vincularFinancas({ movimentacaoId, lancamentoId }: { movimentacaoId: string; lancamentoId: string }) {
  const m = obter<Movimentacao>('movimentacoes', movimentacaoId)
  if (!m) erro('Movimentação não encontrada.')
  if (m!.financasId) erro('Esta movimentação já está ligada a um lançamento.')
  const l = (financas.lancamentos() as Lancamento[]).find((x) => x.id === lancamentoId)
  if (!l || (l.tipo !== 'investimento' && l.tipo !== 'resgate')) erro('Lançamento de investimento/resgate não encontrado.')
  if (listar<Movimentacao>('movimentacoes').some((x) => x.financasId === lancamentoId)) erro('Esse lançamento já está ligado a outra movimentação.')
  return salvar<Movimentacao>('movimentacoes', { ...m!, financasId: lancamentoId })
}

function categoriaFinancas(cat: string | null): string {
  return ({ Reserva: 'Reserva', RendaFixa: 'Renda Fixa', TesouroDireto: 'Tesouro Direto', Acoes: 'Ações', FII: "FII's", Fundos: 'Fundos', Cripto: 'Outros', Previdencia: 'Previdência', Outros: 'Outros' } as Record<string, string>)[cat ?? ''] ?? 'Outros'
}

// ---------------------------------------------------------------- integração: o Finanças alimenta o Patrimônio
const META_INICIO = 'integracao_inicio'

/** Primeiro mês integrado: o seguinte ao último fechamento. Meses já fechados não são tocados. */
function inicioIntegracao(): string {
  const gravado = getMeta(META_INICIO)
  if (gravado) return gravado
  const ult = listar<Fechamento>('fechamentos').filter((f) => f.status === 'confirmado').map((f) => [f.ano, f.mes] as [number, number])
    .concat(listar<Posicao>('posicoes').filter((p) => p.saldo != null).map((p) => [p.ano, p.mes] as [number, number]))
    .sort((a, b) => a[0] * 12 + a[1] - (b[0] * 12 + b[1])).at(-1)
  const hoje = new Date()
  const inicio = ult ? chaveMes(...mesSeguinte(ult[0], ult[1])) : chaveMes(hoje.getFullYear(), hoje.getMonth() + 1)
  setMeta(META_INICIO, inicio)
  return inicio
}

const aportesDoFinancas = () => (financas.lancamentos() as Lancamento[]).filter((l) => !l.foraDoFluxo && (l.tipo === 'investimento' || l.tipo === 'resgate'))

/**
 * A qual investimento o lançamento pertence: o escolhido à mão; senão o único ativo da subcategoria; senão,
 * sem subcategoria, o único ativo que existe. Em caso de dúvida devolve null e a tela Conferir pergunta.
 */
function investimentoDo(l: Lancamento, invs: Investimento[]): string | null {
  if (l.investimentoId) return invs.some((i) => i.id === l.investimentoId) ? l.investimentoId : null
  const ativos = invs.filter((i) => i.situacao === 'ativo')
  const daSub = l.subcategoria ? ativos.filter((i) => categoriaFinancas(i.categoria) === l.subcategoria || i.nome === l.subcategoria) : ativos
  return daSub.length === 1 ? daSub[0].id : null
}

function aportesSemInvestimento(): Conciliacao['semInvestimento'] {
  const inicio = getMeta(META_INICIO)
  if (!inicio) return []
  const ligados = new Set(listar<Movimentacao>('movimentacoes').map((m) => m.financasId).filter(Boolean))
  return aportesDoFinancas().filter((l) => l.data.slice(0, 7) >= inicio && !ligados.has(l.id) && !l.origem?.startsWith('patrimonio:'))
    .map((l) => ({ id: l.id, data: l.data, tipo: l.tipo as 'investimento' | 'resgate', valor: l.valor, descricao: l.descricao, subcategoria: l.subcategoria }))
}

/**
 * Deixa as movimentações iguais aos aportes e resgates do Finanças: cria as que faltam (a partir do primeiro mês
 * integrado), acompanha edições e retira as excluídas. Pode rodar quantas vezes for: sem mudança, não grava nada.
 * `apagar: false` (depois de restaurar ou limpar o Finanças) só desfaz o vínculo, sem perder movimentações.
 */
export function sincronizar({ apagar = true }: { apagar?: boolean } = {}) {
  const inicio = inicioIntegracao()
  const lancs = aportesDoFinancas()
  const porId = new Map(lancs.map((l) => [l.id, l]))
  const r = { criadas: 0, atualizadas: 0, removidas: 0 }
  transacao(() => {
    const invs = listar<Investimento>('investimentos')
    const contas = listar<Conta>('contas')
    const ligados = new Set<string>()
    for (const m of listar<Movimentacao>('movimentacoes')) {
      if (!m.financasId) continue
      const l = porId.get(m.financasId)
      const veioDeLa = m.origem === `financas:${m.financasId}`
      const periodo = [periodoDe(m as unknown as Obj)].filter((x): x is string => !!x)
      if (!l) {
        if (veioDeLa && apagar) {
          excluir('movimentacoes', m.id); r.removidas++
          registrarAlteracao({ entidade: 'movimentacoes', entidadeId: m.id, descricao: 'Lançamento excluído no Finanças', antes: m, depois: null, motivo: null, periodosAfetados: periodo })
        } else salvar('movimentacoes', { ...m, financasId: null, origem: veioDeLa ? 'manual' : m.origem })
        continue
      }
      ligados.add(l.id)
      const entrada = l.tipo === 'investimento'
      const tipo = (entrada ? ENTRADAS : SAIDAS).includes(m.tipo) ? m.tipo : entrada ? 'aplicacao' : 'resgate'
      const investimentoId = l.investimentoId && invs.some((i) => i.id === l.investimentoId) ? l.investimentoId : m.investimentoId
      if (m.tipo === tipo && m.valor === l.valor && m.data === l.data && m.investimentoId === investimentoId) continue
      const nova = salvar<Movimentacao>('movimentacoes', normalizar('movimentacoes', { ...m, tipo, valor: l.valor, data: l.data, investimentoId }))
      r.atualizadas++
      registrarAlteracao({ entidade: 'movimentacoes', entidadeId: m.id, descricao: 'Lançamento alterado no Finanças', antes: m, depois: nova, motivo: null, periodosAfetados: [...new Set([...periodo, l.data.slice(0, 7)])] })
    }
    for (const l of lancs) {
      if (ligados.has(l.id) || l.data.slice(0, 7) < inicio || l.origem?.startsWith('patrimonio:')) continue
      const investimentoId = investimentoDo(l, invs)
      if (!investimentoId) continue
      const conta = l.conta ? contas.find((c) => c.financasNome === l.conta || c.nome === l.conta) : null
      salvar('movimentacoes', normalizar('movimentacoes', {
        id: `mov-fin-${l.id}`, investimentoId, tipo: l.tipo === 'investimento' ? 'aplicacao' : 'resgate', data: l.data, valor: l.valor, quantidade: null, preco: null, taxas: null, irrf: null,
        origemRecurso: 'externo', contaId: conta?.id ?? null, foraDaPosicao: false, observacoes: l.descricao, origem: `financas:${l.id}`, origemArquivo: null, situacao: 'confirmada', financasId: l.id,
      }))
      r.criadas++
    }
  })
  return r
}

// ---------------------------------------------------------------- Conferir: resoluções de um clique
/** Guarda que o usuário conferiu: a diferença do mês (`conc:AAAA-MM`) ou um valor antigo (`valor:<id>`). */
export function aceitar({ itens }: { itens: { chave: string; valorA: number | null; valorB: number | null }[] }) {
  transacao(() => { for (const i of itens) { const id = `ace-${i.chave}`; excluir('aceites', id); salvar('aceites', { ...i, id }) } })
  return { ok: true as const }
}
export function desfazerAceite({ chave }: { chave: string }) { excluir('aceites', `ace-${chave}`); return { ok: true as const } }

/** Resgate gravado como aplicação, ou o contrário: troca o sentido e deixa registrado. */
export function trocarSentido({ movimentacaoId }: { movimentacaoId: string }) {
  const m = obter<Movimentacao>('movimentacoes', movimentacaoId)
  if (!m) erro('Movimentação não encontrada.')
  recusarSeVemDoFinancas(m)
  const oposto = ({ aplicacao: 'resgate', resgate: 'aplicacao', compra: 'venda', venda: 'compra' } as Record<string, string>)[m!.tipo]
  if (!oposto) erro('Só aplicações, resgates, compras e vendas têm sentido oposto.')
  return atualizar({ t: 'movimentacoes', id: movimentacaoId, item: { tipo: oposto, motivo: 'sentido corrigido em Conferir' } })
}

const mesDaConciliacao = (ano: number, mes: number) => conciliacao().meses.find((m) => m.ano === ano && m.mes === mes) ?? erro('Nada a conferir neste mês.')

/** O Patrimônio está certo: leva para o Finanças o que falta lá (as movimentações ou, sem elas, a diferença). */
export function valerPatrimonio({ ano, mes }: { ano: number; mes: number }) {
  const m = mesDaConciliacao(ano, mes)
  if (m.aporte == null || !m.diferenca) erro('Não há diferença a lançar.')
  const soltas = m.movimentacoes.filter((x) => !x.financasId)
  // nada lançado lá: cada movimentação vira um lançamento ligado a ela
  if (!m.itens.length && soltas.length && Math.abs(m.liquidoMovs - m.aporte!) < 0.005) {
    for (const x of soltas) financasLancamento({ movimentacaoId: x.id })
    return { lancamentos: soltas.length }
  }
  if (chaveMes(ano, mes) >= inicioIntegracao()) erro('Neste mês os lançamentos do Finanças já alimentam o Patrimônio. Corrija o lançamento no Finanças.')
  const entrada = m.diferenca! > 0
  const invs = listar<Investimento>('investimentos').filter((i) => i.situacao === 'ativo')
  financas.semAviso(() => financas.criarLancamento({
    data: ultimoDiaDoMes(ano, mes), descricao: `${entrada ? 'Aporte' : 'Resgate'} — diferença conferida`, tipo: entrada ? 'investimento' : 'resgate', valor: Math.abs(m.diferenca!),
    grupo: 'Investimentos', categoria: 'Investimentos', subcategoria: invs.length === 1 ? categoriaFinancas(invs[0].categoria) : null, conta: null, formaPagamento: null, parcela: null, totalParcelas: null,
    observacoes: 'Criado em Patrimônio → Conferir.', origem: `conferencia:${chaveMes(ano, mes)}`, origemArquivo: null, diaConhecido: true, foraDoFluxo: false, ledger: null, recorrenciaId: null,
  }))
  return { lancamentos: 1 }
}

/** O Finanças está certo: o mês no Patrimônio passa a usar os lançamentos de lá. */
export function valerFinancas({ ano, mes }: { ano: number; mes: number }) {
  const m = mesDaConciliacao(ano, mes)
  const invs = listar<Investimento>('investimentos')
  const lancs = new Map(aportesDoFinancas().map((l) => [l.id, l]))
  const novos = m.itens.filter((i) => !i.movimentacaoId).map((i) => lancs.get(i.id)!)
  const trocar = m.movimentacoes.length > 0
  if (trocar && novos.some((l) => !investimentoDo(l, invs))) erro('Escolha antes o investimento de cada lançamento deste mês no Finanças.')
  return transacao(() => {
    if (trocar) {
      for (const x of m.movimentacoes.filter((x) => !x.financasId)) {
        const antes = obter<Obj>('movimentacoes', x.id)!
        excluir('movimentacoes', x.id)
        registrarAlteracao({ entidade: 'movimentacoes', entidadeId: x.id, descricao: 'Substituída pelos lançamentos do Finanças', antes, depois: null, motivo: 'conferido em Conferir', periodosAfetados: [chaveMes(ano, mes)] })
      }
      for (const l of novos) criarMovimentacaoDoFinancas({ lancamentoId: l.id, investimentoId: investimentoDo(l, invs)! })
    }
    const antes = obter<Obj>('fluxosConsolidados', `fc-${ano}-${String(mes).padStart(2, '0')}`)
    if (antes?.aportesLiquidos != null || !trocar) {
      salvarFluxo(ano, mes, { aportesLiquidos: m.liquido, origem: `financas:${m.itens.length} lançamento(s)`, financasIds: m.itens.map((i) => i.id), observacoes: 'Aporte líquido conferido com o Finanças.' })
      registrarAlteracao({ entidade: 'fluxosConsolidados', entidadeId: `fc-${ano}-${String(mes).padStart(2, '0')}`, descricao: 'Aporte do mês igualado ao Finanças', antes, depois: { aportesLiquidos: m.liquido }, motivo: 'conferido em Conferir', periodosAfetados: [chaveMes(ano, mes)] })
    }
    return { ok: true as const }
  })
}

/** Arquiva todas as anotações deixadas pela importação da planilha. */
export function arquivarPendencias() {
  const abertas = listar<Obj>('pendencias').filter((p) => !p.resolvido)
  transacao(() => { for (const p of abertas) salvar('pendencias', { ...p, resolvido: true }) })
  return { arquivadas: abertas.length }
}
