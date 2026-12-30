import type { Lancamento, Grupo, Recorrencia } from '@fin-shared/types'
import { GRUPOS_DESPESA } from '@fin-shared/types'

export interface ResumoMes {
  ano: number
  mes: number
  receitaBruta: number
  deducoes: number
  renda: number
  gastos: number
  porGrupo: Record<Grupo, number>
  aportes: number
  resgates: number
  saldo: number
  pctComprometido: number
  pctInvestido: number
  n: number
  temDados: boolean
}

const r2 = (v: number) => Math.round(v * 100) / 100

/** Lançamentos do fluxo (exclui razões auxiliares). */
export const noFluxo = (L: Lancamento[]) => L.filter((l) => !l.foraDoFluxo)

export function doMes(L: Lancamento[], ano: number, mes: number): Lancamento[] {
  return L.filter((l) => !l.foraDoFluxo && l.ano === ano && l.mes === mes)
}

export function resumoMes(L: Lancamento[], ano: number, mes: number): ResumoMes {
  const M = doMes(L, ano, mes)
  const porGrupo = { Fixas: 0, Variáveis: 0, Extras: 0, Adicionais: 0 } as Record<Grupo, number>
  let receitaBruta = 0, deducoes = 0, gastos = 0, aportes = 0, resgates = 0
  for (const l of M) {
    switch (l.tipo) {
      case 'receita': receitaBruta += l.valor; break
      case 'deducao': deducoes += l.valor; break
      case 'despesa': gastos += l.valor; porGrupo[(l.grupo ?? 'Variáveis') as Grupo] = (porGrupo[(l.grupo ?? 'Variáveis') as Grupo] ?? 0) + l.valor; break
      case 'investimento': aportes += l.valor; break
      case 'resgate': resgates += l.valor; break
    }
  }
  const renda = receitaBruta - deducoes
  const saldo = renda - gastos - aportes + resgates
  return {
    ano, mes, receitaBruta: r2(receitaBruta), deducoes: r2(deducoes), renda: r2(renda), gastos: r2(gastos), porGrupo,
    aportes: r2(aportes), resgates: r2(resgates), saldo: r2(saldo),
    pctComprometido: renda > 0 ? gastos / renda : 0, pctInvestido: renda > 0 ? aportes / renda : 0,
    n: M.length, temDados: M.length > 0,
  }
}

export interface ResultadoMes { mes: number; temDados: boolean; renda: number; gastos: number; resultado: number; /** resgates − aplicações: fica fora do resultado */ investimentos: number; andamento: boolean }
/**
 * Como cada mês do ano terminou: renda menos gastos. Aplicar não é gastar e resgatar não é ganhar, então os
 * investimentos ficam de fora: tirar da reserva não deixa um mês no azul.
 */
export function resultadosDoAno(L: Lancamento[], ano: number, hoje = new Date()): ResultadoMes[] {
  const atual = hoje.getFullYear() * 12 + hoje.getMonth() + 1
  return Array.from({ length: 12 }, (_, i) => {
    const r = resumoMes(L, ano, i + 1)
    return { mes: i + 1, temDados: r.temDados, renda: r.renda, gastos: r.gastos, resultado: r2(r.renda - r.gastos), investimentos: r2(r.resgates - r.aportes), andamento: ano * 12 + i + 1 >= atual }
  })
}

export function anosDisponiveis(L: Lancamento[]): number[] {
  return [...new Set(noFluxo(L).map((l) => l.ano))].sort()
}

export function mesesComDados(L: Lancamento[], ano: number): number[] {
  return [...new Set(noFluxo(L).filter((l) => l.ano === ano).map((l) => l.mes))].sort((a, b) => a - b)
}

/** Último mês com dados (para seleção inicial). */
export function ultimoMesComDados(L: Lancamento[], hoje = new Date()): { ano: number; mes: number } {
  const F = noFluxo(L)
  if (!F.length) return { ano: hoje.getFullYear(), mes: hoje.getMonth() + 1 }
  // parcelas e recorrências já lançadas para meses futuros não devem abrir o painel no futuro
  const atual = hoje.getFullYear() * 12 + hoje.getMonth() + 1
  let ate = 0, qualquer = 0
  for (const l of F) {
    const k = l.ano * 12 + l.mes
    if (k > qualquer) qualquer = k
    if (k <= atual && k > ate) ate = k
  }
  const k = ate || qualquer
  return { ano: Math.floor((k - 1) / 12), mes: ((k - 1) % 12) + 1 }
}

export function mesAnterior(ano: number, mes: number): { ano: number; mes: number } {
  return mes === 1 ? { ano: ano - 1, mes: 12 } : { ano, mes: mes - 1 }
}

export interface ItemCategoria { nome: string; valor: number; grupo: Grupo | null; n: number }

export function gastosPorCategoria(L: Lancamento[], ano: number, mes: number, nivel: 'categoria' | 'subcategoria' = 'categoria', filtroCategoria?: string): ItemCategoria[] {
  const map = new Map<string, ItemCategoria>()
  for (const l of doMes(L, ano, mes)) {
    if (l.tipo !== 'despesa') continue
    if (filtroCategoria && l.categoria !== filtroCategoria) continue
    const nome = nomeNivel(l, nivel, !!filtroCategoria)
    const it = map.get(nome) ?? { nome, valor: 0, grupo: l.grupo, n: 0 }
    it.valor += l.valor; it.n++
    map.set(nome, it)
  }
  return [...map.values()].map((i) => ({ ...i, valor: r2(i.valor) })).sort((a, b) => b.valor - a.valor)
}

/**
 * Rótulo no nível pedido. Subcategoria leva o nome da categoria ("Pets › Outros"), para não somar
 * subcategorias homônimas de categorias diferentes — exceto quando a lista já é de uma só categoria.
 */
function nomeNivel(l: Lancamento, nivel: 'categoria' | 'subcategoria', dentroDaCategoria = false): string {
  const cat = l.categoria ?? 'Sem categoria'
  if (nivel === 'categoria') return cat
  const sub = l.subcategoria ?? '(sem subcategoria)'
  return dentroDaCategoria ? sub : `${cat} › ${sub}`
}

export function gastosPorCategoriaAno(L: Lancamento[], ano: number, nivel: 'categoria' | 'subcategoria' = 'categoria'): ItemCategoria[] {
  const map = new Map<string, ItemCategoria>()
  for (const l of noFluxo(L)) {
    if (l.ano !== ano || l.tipo !== 'despesa') continue
    const nome = nomeNivel(l, nivel)
    const it = map.get(nome) ?? { nome, valor: 0, grupo: l.grupo, n: 0 }
    it.valor += l.valor; it.n++
    map.set(nome, it)
  }
  return [...map.values()].map((i) => ({ ...i, valor: r2(i.valor) })).sort((a, b) => b.valor - a.valor)
}

export interface ResumoAno {
  ano: number
  meses: ResumoMes[]
  mesesComDados: number
  totais: { renda: number; gastos: number; aportes: number; resgates: number; saldo: number; porGrupo: Record<Grupo, number> }
  medias: { renda: number; gastos: number; aportes: number; saldo: number }
}

export function resumoAno(L: Lancamento[], ano: number): ResumoAno {
  const meses = Array.from({ length: 12 }, (_, i) => resumoMes(L, ano, i + 1))
  const com = meses.filter((m) => m.temDados)
  const porGrupo = { Fixas: 0, Variáveis: 0, Extras: 0, Adicionais: 0 } as Record<Grupo, number>
  for (const m of com) for (const g of GRUPOS_DESPESA) porGrupo[g] = r2(porGrupo[g] + (m.porGrupo[g] ?? 0))
  const sum = (f: (m: ResumoMes) => number) => r2(com.reduce((s, m) => s + f(m), 0))
  const k = Math.max(com.length, 1)
  const totais = { renda: sum((m) => m.renda), gastos: sum((m) => m.gastos), aportes: sum((m) => m.aportes), resgates: sum((m) => m.resgates), saldo: sum((m) => m.saldo), porGrupo }
  return { ano, meses, mesesComDados: com.length, totais, medias: { renda: r2(totais.renda / k), gastos: r2(totais.gastos / k), aportes: r2(totais.aportes / k), saldo: r2(totais.saldo / k) } }
}

/** Lançamentos individuais fora do padrão: > 8% da renda do mês ou > 3× a mediana da subcategoria nos últimos 12 meses (preços de anos atrás não servem de régua). */
export function despesasIncomuns(L: Lancamento[], ano: number, mes: number, renda: number): Lancamento[] {
  const hist = new Map<string, number[]>()
  for (const l of noFluxo(L)) {
    const ha = ano * 12 + mes - (l.ano * 12 + l.mes)
    if (l.tipo !== 'despesa' || ha < 1 || ha > 12) continue
    const k = `${l.categoria}|${l.subcategoria}`
    hist.set(k, [...(hist.get(k) ?? []), l.valor])
  }
  const mediana = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0 }
  return doMes(L, ano, mes).filter((l) => {
    if (l.tipo !== 'despesa') return false
    const h = hist.get(`${l.categoria}|${l.subcategoria}`) ?? []
    const med = mediana(h)
    // grande em relação à renda e sem histórico compatível (evita marcar aluguel, empréstimo etc.)
    const grande = renda > 0 && l.valor > renda * 0.08 && (h.length < 3 || l.valor > med * 2)
    const atipico = h.length >= 4 && med > 0 && l.valor > med * 3 && l.valor > 150
    return grande || atipico
  }).sort((a, b) => b.valor - a.valor).slice(0, 6)
}

// ---------------------------------------------------------------- mês em andamento: comparação justa e previsão
const mediana = (a: number[]): number => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2 }
const diaDe = (l: Lancamento): number => (l.diaConhecido && Number(l.data.slice(0, 4)) === l.ano && Number(l.data.slice(5, 7)) === l.mes ? Number(l.data.slice(8, 10)) : 1)
const mesesAntes = (ano: number, mes: number, n: number) => { const out: { ano: number; mes: number }[] = []; let c = mesAnterior(ano, mes); for (let i = 0; i < n; i++) { out.push(c); c = mesAnterior(c.ano, c.mes) } return out }

/**
 * Até que dia comparar. No mês corrente, o último dia com lançamento (quem anota até o dia 18 deve ser comparado
 * com o dia 18 do mês passado, não com o mês inteiro). Mês encerrado: null, vale o mês todo.
 */
export function diaDeCorte(L: Lancamento[], ano: number, mes: number, hoje = new Date()): number | null {
  if (ano !== hoje.getFullYear() || mes !== hoje.getMonth() + 1) return null
  const dias = doMes(L, ano, mes).map(diaDe).filter((d) => d <= hoje.getDate())
  return dias.length ? Math.max(...dias) : hoje.getDate()
}

export interface LinhaComparada { nome: string; atual: number; anterior: number; delta: number }
/** Despesas do mês até o dia de corte; com `categoria`, só as dela. */
const gastosAteCorte = (L: Lancamento[], ano: number, mes: number, corte: number | null, categoria?: string) =>
  doMes(L, ano, mes).filter((l) => l.tipo === 'despesa' && (corte == null || diaDe(l) <= corte) && (categoria == null || (l.categoria ?? 'Sem categoria') === categoria))

/** Os lançamentos por trás de cada linha de `compararGastos(…, categoria)`, do mais recente ao mais antigo. */
export function lancamentosPorSubcategoria(L: Lancamento[], ano: number, mes: number, corte: number | null, categoria: string): Map<string, Lancamento[]> {
  const r = new Map<string, Lancamento[]>()
  for (const l of gastosAteCorte(L, ano, mes, corte, categoria)) { const k = nomeNivel(l, 'subcategoria', true); r.set(k, [...(r.get(k) ?? []), l]) }
  for (const ls of r.values()) ls.sort((a, b) => b.data.localeCompare(a.data) || b.valor - a.valor)
  return r
}

/** Gastos por categoria até o dia de corte, neste mês e no anterior. `categoria` abre as subcategorias dela. */
export function compararGastos(L: Lancamento[], ano: number, mes: number, corte: number | null, categoria?: string): { linhas: LinhaComparada[]; atual: number; anterior: number } {
  const soma = (a: number, m: number) => {
    const r = new Map<string, number>()
    for (const l of gastosAteCorte(L, a, m, corte, categoria)) {
      const nome = nomeNivel(l, categoria != null ? 'subcategoria' : 'categoria', categoria != null)
      r.set(nome, (r.get(nome) ?? 0) + l.valor)
    }
    return r
  }
  const p = mesAnterior(ano, mes), a = soma(ano, mes), b = soma(p.ano, p.mes)
  const linhas = [...new Set([...a.keys(), ...b.keys()])].map((nome) => { const x = r2(a.get(nome) ?? 0), y = r2(b.get(nome) ?? 0); return { nome, atual: x, anterior: y, delta: r2(x - y) } })
    .sort((x, y) => y.atual - x.atual || y.anterior - x.anterior)
  const total = (m: Map<string, number>) => r2([...m.values()].reduce((s, v) => s + v, 0))
  return { linhas, atual: total(a), anterior: total(b) }
}

export interface ContaMensal { categoria: string; subcategoria: string | null; descricao: string; valor: number; dia: number; grupo: Grupo | null }
/**
 * Contas que se repetem todo mês: a subcategoria aparece em cada um dos 6 meses anteriores, em um ou dois
 * lançamentos, com valor parecido. Supermercado e gasolina também aparecem sempre, mas não são contas.
 */
export function contasMensais(L: Lancamento[], ano: number, mes: number): ContaMensal[] {
  const janela = mesesAntes(ano, mes, 6).map((m) => doMes(L, m.ano, m.mes).filter((l) => l.tipo === 'despesa' && l.valor > 0 && !l.parcelamentoId))
  if (janela.some((M) => !M.length)) return []
  const porMes = janela.map((M) => { const r = new Map<string, Lancamento[]>(); for (const l of M) { if (!l.subcategoria) continue; const k = `${l.categoria}|${l.subcategoria}`; r.set(k, [...(r.get(k) ?? []), l]) } return r })
  const out: ContaMensal[] = []
  for (const k of porMes[0].keys()) {
    const ls = porMes.map((r) => r.get(k))
    if (ls.some((x) => !x || x.length > 2)) continue
    const valores = ls.map((x) => x!.reduce((s, l) => s + l.valor, 0))
    const media = valores.reduce((s, v) => s + v, 0) / valores.length
    if ((Math.max(...valores) - Math.min(...valores)) / media > 0.6) continue
    const ult = ls[0]![0]
    // o valor esperado é o dos 3 meses mais recentes: acompanha reajustes sem seguir um mês atípico
    out.push({ categoria: ult.categoria ?? 'Sem categoria', subcategoria: ult.subcategoria, descricao: ult.descricao, valor: r2(mediana(valores.slice(0, 3))), dia: Math.round(mediana(ls.map((x) => diaDe(x![0])))), grupo: ult.grupo })
  }
  return out.sort((a, b) => b.valor - a.valor)
}

export interface Previsao {
  /** contas de todo mês ainda não lançadas (as detectadas e as recorrências cadastradas) */
  faltam: { nome: string; valor: number; recorrencia: Recorrencia | null; conta: ContaMensal | null }[]
  totalFaltam: number
  /** receitas e descontos recorrentes ainda não gerados */
  rendaAGerar: number
  /** gasto do dia a dia do corte ao fim do mês: mediana dos 6 meses anteriores, sem as contas de todo mês */
  restante: number
  gastosPrevistos: number
  saldoPrevisto: number
}
/** Como o mês corrente deve terminar. */
export function preverMes(L: Lancamento[], recorrencias: Recorrencia[], ano: number, mes: number, corte: number): Previsao {
  const M = doMes(L, ano, mes), r = resumoMes(L, ano, mes)
  const comp = `${ano}-${String(mes).padStart(2, '0')}`
  const tem = (categoria: string | null, subcategoria: string | null) => M.some((l) => l.tipo === 'despesa' && l.categoria === categoria && l.subcategoria === subcategoria)
  const pendentes = recorrencias.filter((x) => x.ativo && x.inicio <= comp && (!x.fim || x.fim >= comp) && !M.some((l) => l.recorrenciaId === x.id))
  const recDespesa = pendentes.filter((x) => x.tipo === 'despesa' && !tem(x.categoria, x.subcategoria))
  const contas = contasMensais(L, ano, mes)
  const detectadas = contas.filter((c) => !tem(c.categoria, c.subcategoria) && !recDespesa.some((x) => x.categoria === c.categoria && x.subcategoria === c.subcategoria))
  const faltam: Previsao['faltam'] = [...recDespesa.map((x) => ({ nome: x.descricao, valor: x.valor, recorrencia: x, conta: null })), ...detectadas.map((c) => ({ nome: c.subcategoria ?? c.descricao, valor: c.valor, recorrencia: null, conta: c }))].sort((a, b) => b.valor - a.valor)
  const ehConta = new Set(contas.map((c) => `${c.categoria}|${c.subcategoria}`))
  const restos = mesesAntes(ano, mes, 6).map((m) => doMes(L, m.ano, m.mes)).filter((X) => X.length)
    .map((X) => X.filter((l) => l.tipo === 'despesa' && diaDe(l) > corte && !ehConta.has(`${l.categoria}|${l.subcategoria}`)).reduce((s, l) => s + l.valor, 0))
  const totalFaltam = r2(faltam.reduce((s, f) => s + f.valor, 0))
  const restante = r2(Math.max(0, mediana(restos)))
  const rendaAGerar = r2(pendentes.reduce((s, x) => s + (x.tipo === 'receita' ? x.valor : x.tipo === 'deducao' ? -x.valor : 0), 0))
  const gastosPrevistos = r2(r.gastos + totalFaltam + restante)
  return { faltam, totalFaltam, rendaAGerar, restante, gastosPrevistos, saldoPrevisto: r2(r.renda + rendaAGerar - gastosPrevistos - r.aportes + r.resgates) }
}

/** Gasto acumulado dia a dia deste mês (até o corte) e do anterior, para o gráfico. */
export function acumuladoComparado(L: Lancamento[], ano: number, mes: number, corte: number | null, previsto: number | null): { dia: number; atual: number | null; anterior: number | null; previsao: number | null }[] {
  const p = mesAnterior(ano, mes)
  const serie = (a: number, m: number) => { const d = new Array(32).fill(0); for (const l of doMes(L, a, m)) if (l.tipo === 'despesa') d[diaDe(l)] += l.valor; for (let i = 1; i < 32; i++) d[i] += d[i - 1]; return d.map(r2) }
  const A = serie(ano, mes), B = serie(p.ano, p.mes)
  const nA = new Date(ano, mes, 0).getDate(), nB = new Date(p.ano, p.mes, 0).getDate(), temB = doMes(L, p.ano, p.mes).length > 0
  return Array.from({ length: Math.max(nA, temB ? nB : 0) }, (_, i) => {
    const dia = i + 1
    return {
      dia, atual: dia <= (corte ?? nA) ? A[dia] : null, anterior: temB && dia <= nB ? B[dia] : null,
      previsao: corte != null && previsto != null && corte < nA && dia >= corte && dia <= nA ? r2(A[corte] + ((previsto - A[corte]) * (dia - corte)) / (nA - corte)) : null,
    }
  })
}
