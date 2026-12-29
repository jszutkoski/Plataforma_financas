/** Tela Conferir: o que é diferença de verdade, o que se resolve com um clique e o que não pode ser perdido. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as pat from './api.ts'
import * as fin from '../financas/api.ts'
import { listar } from './db.ts'
import { indexar, resumoMes, type Base } from '../../shared/patrimonio/calc.ts'
import type { Alteracao, FluxoConsolidado, Movimentacao } from '../../shared/patrimonio/types.ts'

const lanc = (o: Record<string, unknown>) => fin.criarLancamento({ data: '2023-01-10', descricao: 'x', tipo: 'investimento', valor: 1000, grupo: null, categoria: 'Investimentos', subcategoria: 'Reserva', conta: null, formaPagamento: null, parcela: null, totalParcelas: null, observacoes: null, origem: null, origemArquivo: null, diaConhecido: true, foraDoFluxo: false, ledger: null, recorrenciaId: null, ...o } as never)
const inv = pat.criar({ t: 'investimentos', item: { nome: 'Reserva', categoria: 'Reserva', situacao: 'ativo', dataInicio: '2023-01-01' } }) as { id: string }
const mov = (o: Record<string, unknown>) => pat.criar({ t: 'movimentacoes', item: { investimentoId: inv.id, tipo: 'aplicacao', data: '2023-01-31', valor: 1000, origemRecurso: 'externo', ...o } }) as { id: string }
const mes = (a: number, m: number) => { const b = pat.base() as unknown as Base; return resumoMes(b, indexar(b), a, m) }
const situacao = (a: number, m: number) => pat.conciliacao().meses.find((x) => x.ano === a && x.mes === m)?.situacao
const fecha = (ano: number, m: number, saldo: number, o: Record<string, unknown> = {}) => pat.fechamento({ ano, mes: m, status: 'confirmado', movimentacoesConfirmadas: true, observacoes: null, posicoes: [{ investimentoId: inv.id, saldo }], movimentacoes: [], ...o })

test('salvar um mês de novo preserva ajuste, Ibovespa e o vínculo com o Finanças', () => {
  pat.criar({ t: 'fluxosConsolidados', item: { ano: 2022, mes: 5, aportesLiquidos: 1000, ajuste: 50, ajusteMotivo: 'correção', ibov: 0.012, origem: 'financas:1 lançamento(s)', financasIds: ['x1'] } })
  fecha(2022, 5, 5000, { fluxo: { aportesLiquidos: 1000, proventos: null, origem: 'manual' } })
  const f = () => listar<FluxoConsolidado>('fluxosConsolidados').find((x) => x.ano === 2022 && x.mes === 5)!
  assert.deepEqual([f().ajuste, f().ajusteMotivo, f().ibov, f().origem, f().financasIds], [50, 'correção', 0.012, 'financas:1 lançamento(s)', ['x1']])
  fecha(2022, 5, 5000, { fluxo: { aportesLiquidos: 900, origem: 'manual' } })
  assert.deepEqual([f().aportesLiquidos, f().ajuste, f().ibov, f().origem, f().financasIds], [900, 50, 0.012, 'manual', []])
})

test('aporte no total e resgate na linha não são aceitos juntos', () => {
  const m = { investimentoId: inv.id, tipo: 'resgate' as const, data: '2022-06-30', valor: 300, origemRecurso: 'externo' as const }
  assert.throws(() => fecha(2022, 6, 5400, { movimentacoes: [m], fluxo: { aportesLiquidos: 300 } }), /não bate com as aplicações e resgates/)
  assert.equal(listar('posicoes', 'ano = 2022 AND mes = 6').length, 0, 'nada foi gravado')
  fecha(2022, 6, 5400, { movimentacoes: [{ ...m, tipo: 'aplicacao' }], fluxo: { aportesLiquidos: 300 } })
  assert.equal(mes(2022, 6).resultado, 100)
})

test('salvar sem mudar nada não entra no histórico', () => {
  const m = mov({ data: '2022-06-15', origemRecurso: 'interno' })
  const n = listar<Alteracao>('alteracoes').length
  pat.atualizar({ t: 'movimentacoes', id: m.id, item: { valor: 1000 } })
  assert.equal(listar<Alteracao>('alteracoes').length, n)
  pat.atualizar({ t: 'movimentacoes', id: m.id, item: { valor: 1001 } })
  assert.equal(listar<Alteracao>('alteracoes').length, n + 1)
})

test('sentido trocado: corrigir a movimentação libera o resultado do mês', () => {
  fecha(2022, 7, 6500)
  // registro antigo, gravado antes de a tela recusar sinais opostos
  pat.criar({ t: 'fluxosConsolidados', item: { ano: 2022, mes: 7, aportesLiquidos: 1000, origem: 'manual' } })
  const m = mov({ tipo: 'resgate', data: '2022-07-31' })
  assert.equal(mes(2022, 7).resultado, null)
  pat.trocarSentido({ movimentacaoId: m.id })
  assert.equal(mes(2022, 7).resultado, 100)
})

test('meses em que o Finanças não acompanhava investimentos saem da lista; um mês isolado, não', () => {
  lanc({ data: '2023-01-10' }); mov({ data: '2023-01-31' })
  for (const m of [3, 6, 9]) mov({ data: `2023-${String(m).padStart(2, '0')}-28`, valor: 70 }) // fev–out/2023: 9 meses sem lançamento
  lanc({ data: '2023-11-10', valor: 200 }); mov({ data: '2023-11-30', valor: 205 })
  mov({ data: '2023-12-31', tipo: 'resgate', valor: 300 }) // só dezembro sem lançamento
  lanc({ data: '2024-01-10', tipo: 'resgate', valor: 250 }); mov({ data: '2024-01-31', valor: 800 }); mov({ data: '2024-01-31', tipo: 'resgate', valor: 2500 })
  assert.deepEqual([1, 3, 6, 9, 11, 12].map((m) => situacao(2023, m)), ['confere', 'sem_controle', 'sem_controle', 'sem_controle', 'diferente', 'so_patrimonio'])
})

test('aceitar vale enquanto os valores forem os mesmos', () => {
  pat.aceitar({ itens: [{ chave: 'conc:2023-11', valorA: 200, valorB: 205 }] })
  assert.equal(situacao(2023, 11), 'aceito')
  lanc({ data: '2023-11-20', valor: 1 })
  assert.equal(situacao(2023, 11), 'diferente')
})

test('vale o Patrimônio: leva ao Finanças a movimentação que falta ou só a diferença', () => {
  fecha(2024, 2, 5000)
  pat.sincronizar() // marca o início da integração, depois destes meses
  const n = fin.lancamentos().length
  assert.equal(pat.valerPatrimonio({ ano: 2023, mes: 12 }).lancamentos, 1)
  assert.equal(situacao(2023, 12), 'confere')
  assert.ok(listar<Movimentacao>('movimentacoes').find((m) => m.data === '2023-12-31')?.financasId, 'ficam ligados')
  pat.valerPatrimonio({ ano: 2024, mes: 1 }) // −1.700 aqui, −250 lá
  const novo = fin.lancamentos().find((l) => l.origem === 'conferencia:2024-01')!
  assert.deepEqual([novo.tipo, novo.valor, novo.data], ['resgate', 1450, '2024-01-31'])
  assert.equal(situacao(2024, 1), 'confere')
  assert.equal(fin.lancamentos().length, n + 2)
})

test('vale o Finanças: o mês passa a usar os lançamentos de lá', () => {
  pat.valerFinancas({ ano: 2023, mes: 11 }) // 200 + 1 lá, 205 aqui
  assert.equal(situacao(2023, 11), 'confere')
  assert.deepEqual(listar<Movimentacao>('movimentacoes', 'ano = 2023 AND mes = 11').map((m) => m.valor).sort(), [1, 200])
})
