/** Regressão dos cálculos do painel do Finanças (auditoria FIN-004, FIN-013). Dados sintéticos. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resumoMes, gastosPorCategoria, gastosPorCategoriaAno } from './analytics.ts'
import type { Lancamento } from '@fin-shared/types'

let seq = 0
const L = (o: Partial<Lancamento>): Lancamento => ({ id: `l${++seq}`, data: '2026-03-10', ano: 2026, mes: 3, descricao: 'x', tipo: 'despesa', valor: 10, grupo: 'Variáveis', categoria: 'A', subcategoria: null, conta: null, formaPagamento: null, parcela: null, totalParcelas: null, observacoes: null, origem: null, origemArquivo: null, diaConhecido: true, foraDoFluxo: false, ledger: null, recorrenciaId: null, parcelamentoId: null, criadoEm: '', atualizadoEm: '', ...o })

test('invariantes do mês: saldo e soma das naturezas', () => {
  const M = [L({ tipo: 'receita', valor: 5000, grupo: 'Receita' }), L({ tipo: 'deducao', valor: 800, grupo: 'Dedução' }), L({ valor: 1200, grupo: 'Fixas' }), L({ valor: 300.1, grupo: 'Variáveis' }), L({ valor: 99.9, grupo: 'Extras' }), L({ tipo: 'investimento', valor: 1000, grupo: 'Investimentos' }), L({ tipo: 'resgate', valor: 200, grupo: 'Investimentos' })]
  const r = resumoMes(M, 2026, 3)
  assert.equal(r.renda, 4200)
  assert.equal(r.gastos, 1600)
  assert.equal(r.saldo, 4200 - 1600 - 1000 + 200)
  const soma = Object.values(r.porGrupo).reduce((s, v) => s + v, 0)
  assert.equal(Math.round(soma * 100) / 100, r.gastos)
})

test('FIN-013: subcategorias homônimas de categorias diferentes não se somam', () => {
  const M = [L({ categoria: 'Pets', subcategoria: 'Outros', valor: 50 }), L({ categoria: 'Veículos', subcategoria: 'Outros', valor: 70 }), L({ categoria: 'Farmácia', subcategoria: null, valor: 30 })]
  assert.deepEqual(gastosPorCategoria(M, 2026, 3, 'subcategoria').map((i) => [i.nome, i.valor]), [['Veículos › Outros', 70], ['Pets › Outros', 50], ['Farmácia › (sem subcategoria)', 30]])
  assert.deepEqual(gastosPorCategoriaAno(M, 2026, 'subcategoria').map((i) => i.nome).sort(), ['Farmácia › (sem subcategoria)', 'Pets › Outros', 'Veículos › Outros'])
  // dentro de uma categoria (detalhe do painel), só o nome da subcategoria
  assert.deepEqual(gastosPorCategoria(M, 2026, 3, 'subcategoria', 'Pets').map((i) => i.nome), ['Outros'])
})

test('FIN-016: o painel abre no mês atual (ou no último anterior com dados), não numa parcela futura', async () => {
  const { ultimoMesComDados } = await import('./analytics.ts')
  const hoje = new Date(2026, 9, 11) // out/2026
  const M = [L({ ano: 2026, mes: 9 }), L({ ano: 2027, mes: 3, data: '2027-03-10' })]
  assert.deepEqual(ultimoMesComDados(M, hoje), { ano: 2026, mes: 9 })
  assert.deepEqual(ultimoMesComDados([L({ ano: 2026, mes: 12 })], hoje), { ano: 2026, mes: 12 }, 'só há meses futuros: abre no mais recente')
  assert.deepEqual(ultimoMesComDados([L({ ano: 2025, mes: 12 })], hoje), { ano: 2025, mes: 12 })
})

test('valores: 13,5 mil não vira 14 mil no eixo; ocultar mascara o Finanças inteiro', async () => {
  const f = await import('./format.ts')
  assert.equal(f.fmtCompact(13500), 'R$ 13,5 mil')
  f.definirOculto(true)
  assert.ok(![f.fmtBRL(1234.5), f.fmtBRLInt(1234.5), f.fmtCompact(13500)].some((x) => /\d/.test(x)))
  f.definirOculto(false)
  assert.match(f.fmtBRL(1234.5), /1\.234,50/)
})

// ---- mês em andamento ----
const D = (ano: number, mes: number, dia: number, o: Partial<Lancamento>) => L({ ano, mes, data: `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`, ...o })
const hoje = new Date(2026, 11, 28)
/** jun–nov/2026: plano de saúde dia 5, mercado dias 3, 10 e 25, e uma conta que só aparece em dois meses */
const semestre = [6, 7, 8, 9, 10, 11].flatMap((m) => [
  D(2026, m, 5, { categoria: 'Saúde', subcategoria: 'Plano', descricao: 'Plano', valor: 800 + m * 10, grupo: 'Fixas' }),
  ...[3, 10, 25].map((d) => D(2026, m, d, { categoria: 'Alimentação', subcategoria: 'Mercado', valor: 200 })),
  ...(m > 9 ? [D(2026, m, 20, { categoria: 'Casa', subcategoria: 'Obra', valor: 50 })] : []),
])
const dezembro = [D(2026, 12, 1, { tipo: 'receita', valor: 5000, grupo: 'Receita' }), D(2026, 12, 3, { categoria: 'Alimentação', subcategoria: 'Mercado', valor: 180 }), D(2026, 12, 18, { categoria: 'Lazer', subcategoria: 'Bar', valor: 100 })]
const tudo = [...semestre, ...dezembro]

test('mês corrente compara até o último dia lançado; mês encerrado, inteiro', async () => {
  const a = await import('./analytics.ts')
  assert.equal(a.diaDeCorte(tudo, 2026, 12, hoje), 18)
  assert.equal(a.diaDeCorte(tudo, 2026, 11, hoje), null)
  const c = a.compararGastos(tudo, 2026, 12, 18)
  assert.deepEqual([c.atual, c.anterior], [280, 910 + 400]) // novembro sem o mercado do dia 25 e a obra do dia 20
  assert.equal(a.compararGastos(tudo, 2026, 12, null).anterior, 910 + 600 + 50)
  assert.deepEqual(a.compararGastos(tudo, 2026, 12, 18, 'Alimentação').linhas, [{ nome: 'Mercado', atual: 180, anterior: 400, delta: -220 }])
})

test('conta de todo mês é a que se repete com valor parecido; mercado não é conta', async () => {
  const { contasMensais } = await import('./analytics.ts')
  assert.deepEqual(contasMensais(tudo, 2026, 12).map((c) => [c.subcategoria, c.valor, c.dia]), [['Plano', 900, 5]])
  assert.deepEqual(contasMensais(tudo, 2026, 9), [], 'menos de 6 meses de histórico: não arrisca')
})

test('previsão: o que falta lançar e o gasto do dia a dia entram na conta', async () => {
  const { preverMes, acumuladoComparado } = await import('./analytics.ts')
  const p = preverMes(tudo, [], 2026, 12, 18)
  assert.deepEqual(p.faltam.map((f) => [f.nome, f.valor]), [['Plano', 900]])
  assert.equal(p.restante, 200) // depois do dia 18: mercado do dia 25 (a obra só em 2 dos 6 meses)
  assert.equal(p.saldoPrevisto, 5000 - 280 - 900 - 200)
  const rec = { id: 'r1', descricao: 'Plano (modelo)', valor: 950, tipo: 'despesa' as const, grupo: 'Fixas' as const, categoria: 'Saúde', subcategoria: 'Plano', conta: null, formaPagamento: null, dia: 5, inicio: '2026-12', fim: null, observacoes: null, ativo: true }
  assert.deepEqual(preverMes(tudo, [rec], 2026, 12, 18).faltam.map((f) => f.nome), ['Plano (modelo)'], 'a recorrência cadastrada substitui a detectada')
  const g = acumuladoComparado(tudo, 2026, 12, 18, p.gastosPrevistos)
  assert.deepEqual([g[17].atual, g[18].atual, g[17].previsao, g[30].previsao], [280, null, 280, 1380])
})

test('fora do habitual usa os últimos 12 meses, não preços antigos', async () => {
  const { despesasIncomuns } = await import('./analytics.ts')
  const antigos = Array.from({ length: 40 }, (_, i) => D(2020, (i % 12) + 1, 5, { categoria: 'Alimentação', subcategoria: 'Mercado', valor: 50 }))
  const compra = D(2026, 12, 12, { categoria: 'Alimentação', subcategoria: 'Mercado', valor: 260 })
  assert.deepEqual(despesasIncomuns([...antigos, ...tudo, compra], 2026, 12, 5000), [])
  const cara = D(2026, 12, 13, { categoria: 'Alimentação', subcategoria: 'Mercado', valor: 700 })
  assert.deepEqual(despesasIncomuns([...antigos, ...tudo, cara], 2026, 12, 5000).map((l) => l.valor), [700])
})

test('lançamentos da categoria: batem com o total de cada subcategoria e param no dia de corte', async () => {
  const { compararGastos, lancamentosPorSubcategoria } = await import('./analytics.ts')
  const extra = [D(2026, 12, 9, { categoria: 'Alimentação', subcategoria: 'Mercado', valor: 45.5 }), D(2026, 12, 9, { categoria: 'Alimentação', valor: 12 }), D(2026, 12, 25, { categoria: 'Alimentação', subcategoria: 'Mercado', valor: 999 })]
  const L2 = [...tudo, ...extra]
  for (const corte of [18, null]) {
    const itens = lancamentosPorSubcategoria(L2, 2026, 12, corte, 'Alimentação')
    for (const l of compararGastos(L2, 2026, 12, corte, 'Alimentação').linhas) assert.equal((itens.get(l.nome) ?? []).reduce((s, x) => s + x.valor, 0), l.atual, l.nome)
  }
  assert.deepEqual(lancamentosPorSubcategoria(L2, 2026, 12, 18, 'Alimentação').get('Mercado')!.map((l) => l.valor), [45.5, 180])
})

test('resultado do mês é renda menos gastos: aplicar não deixa no vermelho e resgatar não deixa no azul', async () => {
  const { resultadosDoAno } = await import('./analytics.ts')
  const mes = (m: number, renda: number, gasto: number, extra: Partial<Lancamento>[] = []) => [
    D(2026, m, 1, { tipo: 'receita', valor: renda, grupo: 'Receita' }), D(2026, m, 2, { valor: gasto }), ...extra.map((e) => D(2026, m, 3, e))]
  const r = resultadosDoAno([
    ...mes(10, 5000, 4000, [{ tipo: 'investimento', valor: 2600, grupo: null }, { tipo: 'deducao', valor: 500, grupo: null }]),
    ...mes(11, 5000, 5800, [{ tipo: 'resgate', valor: 2000, grupo: null }]),
    ...mes(12, 5000, 1000)], 2026, hoje)
  assert.equal(r.length, 12)
  assert.deepEqual(r.slice(8).map((x) => [x.temDados, x.resultado, x.investimentos, x.andamento]), [[false, 0, 0, false], [true, 500, -2600, false], [true, -800, 2000, false], [true, 4000, 0, true]])
})
