/** Um aporte ou resgate digitado no Finanças vira movimentação no Patrimônio. Dados sintéticos, em memória. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fin from './financas/api.ts'
import * as pat from './patrimonio/api.ts'
import * as integracao from './integracao.ts'
import { listar } from './patrimonio/db.ts'
import { indexar, resumoMes, type Base } from '../shared/patrimonio/calc.ts'
import type { Alteracao, Movimentacao } from '../shared/patrimonio/types.ts'

const lanc = (o: Record<string, unknown>) => ({ data: '2026-11-10', descricao: 'Resgate', tipo: 'resgate', valor: 100, grupo: null, categoria: 'Investimentos', subcategoria: 'Reserva', conta: null, formaPagamento: null, parcela: null, totalParcelas: null, observacoes: null, origem: null, origemArquivo: null, diaConhecido: true, foraDoFluxo: false, ledger: null, recorrenciaId: null, ...o }) as never
const movs = () => listar<Movimentacao>('movimentacoes')
const mes = (a: number, m: number) => { const b = pat.base() as unknown as Base; return resumoMes(b, indexar(b), a, m) }

const reserva = pat.criar({ t: 'investimentos', item: { nome: 'Reserva', categoria: 'Reserva', situacao: 'ativo', dataInicio: '2026-01-01' } }) as { id: string }
const antigo = fin.criarLancamento(lanc({ data: '2026-10-05', valor: 250 }))
pat.fechamento({ ano: 2026, mes: 10, status: 'confirmado', movimentacoesConfirmadas: true, observacoes: null, posicoes: [{ investimentoId: reserva.id, saldo: 10000 }], movimentacoes: [] })
const deNovembro = fin.criarLancamento(lanc({ data: '2026-11-01', tipo: 'investimento', valor: 1300, descricao: 'Aporte' }))
integracao.iniciar()

test('começa no mês seguinte ao último fechamento e não toca nos meses fechados', () => {
  assert.deepEqual(movs().map((m) => [m.financasId, m.tipo, m.valor, m.data, m.investimentoId]), [[deNovembro.id, 'aplicacao', 1300, '2026-11-01', reserva.id]])
  assert.ok(!movs().some((m) => m.financasId === antigo.id))
  assert.deepEqual(pat.sincronizar(), { criadas: 0, atualizadas: 0, removidas: 0 }, 'rodar de novo não muda nada')
})

test('criar, editar, trocar o tipo e excluir no Finanças acompanham no Patrimônio', () => {
  const l = fin.criarLancamento(lanc({ valor: 600 }))
  const dele = () => movs().find((m) => m.financasId === l.id)
  assert.equal(dele()?.tipo, 'resgate')
  fin.atualizarLanc({ id: l.id, input: lanc({ valor: 650, data: '2026-11-12' }) })
  assert.deepEqual([dele()?.valor, dele()?.data], [650, '2026-11-12'])
  fin.atualizarLanc({ id: l.id, input: lanc({ valor: 650, data: '2026-11-12', tipo: 'investimento' }) })
  assert.equal(dele()?.tipo, 'aplicacao')
  fin.atualizarLanc({ id: l.id, input: lanc({ valor: 650, data: '2026-11-12', tipo: 'despesa' }) })
  assert.equal(dele(), undefined, 'deixou de ser aporte ou resgate')
  fin.atualizarLanc({ id: l.id, input: lanc({ valor: 650 }) })
  assert.equal(dele()?.valor, 650)
  fin.excluirLancamento({ id: l.id })
  assert.equal(dele(), undefined)
  assert.ok(listar<Alteracao>('alteracoes').some((a) => a.descricao === 'Lançamento excluído no Finanças'))
})

test('fechar o mês pede só o saldo: o rendimento sai dos lançamentos do Finanças', () => {
  fin.criarLancamento(lanc({ data: '2026-11-20', valor: 800 }))
  pat.fechamento({ ano: 2026, mes: 11, status: 'confirmado', movimentacoesConfirmadas: true, observacoes: null, posicoes: [{ investimentoId: reserva.id, saldo: 10610 }], movimentacoes: [] })
  const r = mes(2026, 11)
  assert.deepEqual([r.aportes, r.resgates, r.resultado], [1300, 800, 110]) // 10.610 − 10.000 − 1.300 + 800
})

test('movimentação que veio do Finanças só se altera por lá', () => {
  assert.throws(() => pat.remover({ t: 'movimentacoes', id: `mov-fin-${deNovembro.id}` }), /vem de um lançamento do Finanças/)
})

test('lançar a partir do Patrimônio não cria movimentação repetida; excluir leva o lançamento junto', () => {
  const m = pat.criar({ t: 'movimentacoes', item: { investimentoId: reserva.id, tipo: 'resgate', data: '2026-12-03', valor: 90, origemRecurso: 'externo' } }) as { id: string }
  const antes = movs().length
  const { financasId } = pat.financasLancamento({ movimentacaoId: m.id })
  assert.equal(movs().length, antes)
  fin.criarLancamento(lanc({ data: '2026-12-04', valor: 10 })) // dispara outra sincronização
  assert.equal(movs().filter((x) => x.valor === 90).length, 1)
  pat.remover({ t: 'movimentacoes', id: m.id })
  assert.ok(!fin.lancamentos().some((l) => l.id === financasId))
})

test('corrigir aqui uma movimentação enviada ao Finanças corrige o lançamento; a que foi digitada lá é recusada', () => {
  const m = pat.criar({ t: 'movimentacoes', item: { investimentoId: reserva.id, tipo: 'resgate', data: '2026-12-05', valor: 70, origemRecurso: 'externo' } }) as { id: string }
  const { financasId } = pat.financasLancamento({ movimentacaoId: m.id })
  pat.atualizar({ t: 'movimentacoes', id: m.id, item: { valor: 75 } })
  assert.equal(fin.lancamentos().find((l) => l.id === financasId)?.valor, 75)
  assert.deepEqual(pat.sincronizar(), { criadas: 0, atualizadas: 0, removidas: 0 })
  assert.throws(() => pat.atualizar({ t: 'movimentacoes', id: `mov-fin-${deNovembro.id}`, item: { valor: 1 } }), /Altere o lançamento lá/)
  pat.remover({ t: 'movimentacoes', id: m.id })
})

test('com dúvida sobre o investimento, pergunta em vez de adivinhar', () => {
  const a = pat.criar({ t: 'investimentos', item: { nome: 'CDB A', categoria: 'RendaFixa', situacao: 'ativo' } }) as { id: string }
  pat.criar({ t: 'investimentos', item: { nome: 'CDB B', categoria: 'RendaFixa', situacao: 'ativo' } })
  const l = fin.criarLancamento(lanc({ tipo: 'investimento', data: '2026-12-10', valor: 500, subcategoria: 'Renda Fixa' }))
  assert.deepEqual(pat.conciliacao().semInvestimento.map((x) => x.id), [l.id])
  fin.definirInvestimento({ id: l.id, investimentoId: a.id })
  assert.equal(pat.conciliacao().semInvestimento.length, 0)
  assert.equal(movs().find((m) => m.financasId === l.id)?.investimentoId, a.id)
})

test('limpar o Finanças não apaga as movimentações do Patrimônio', () => {
  const antes = movs().length
  fin.limpar({ confirmar: 'APAGAR TUDO' })
  assert.equal(movs().length, antes)
  assert.ok(movs().every((m) => !m.financasId))
})
