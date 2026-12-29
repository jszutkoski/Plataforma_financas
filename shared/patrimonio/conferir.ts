/** O que a tela Conferir mostra: só o que precisa de uma decisão. Função pura, usada também no aviso do menu e do painel. */
import { DIFERENCA_PEQUENA, chaveMes, type Conciliacao, type MesConciliacao, type Pendencia } from './types.ts'
import { divergencias, valoresAntigos, type Base, type Divergencia, type Indices, type ValorAntigo } from './calc.ts'

export interface ItensConferir {
  divergencias: Divergencia[]
  semInvestimento: Conciliacao['semInvestimento']
  meses: MesConciliacao[]
  antigos: ValorAntigo[]
  /** diferenças de poucos reais: um clique aceita todas */
  pequenas: MesConciliacao[]
  anotacoes: Pendencia[]
  aceitos: MesConciliacao[]
  /** itens que pedem uma decisão (pequenas e anotações ficam de fora) */
  total: number
}

export function itensConferir(b: Base, ix: Indices, c: Conciliacao | null, pendencias: Pendencia[], hoje: string): ItensConferir {
  const div = divergencias(b, ix)
  const jaListado = new Set(div.map((d) => chaveMes(d.ano, d.mes)))
  const semInv = new Set((c?.semInvestimento ?? []).map((x) => x.id))
  const abertos = (c?.meses ?? []).filter((m) => !['confere', 'aceito', 'sem_controle'].includes(m.situacao) && !jaListado.has(chaveMes(m.ano, m.mes)))
    // mês cuja única diferença são lançamentos à espera do investimento: a pergunta já aparece em outro item
    .filter((m) => !(m.itens.length && !m.movimentacoes.length && m.itens.every((i) => semInv.has(i.id))))
  const pequena = (m: MesConciliacao) => m.situacao === 'diferente' && m.diferenca != null && Math.abs(m.diferenca) <= DIFERENCA_PEQUENA
  const meses = abertos.filter((m) => !pequena(m))
  const antigos = valoresAntigos(b, hoje)
  const semInvestimento = c?.semInvestimento ?? []
  return {
    divergencias: div, semInvestimento, meses, antigos, pequenas: abertos.filter(pequena), anotacoes: pendencias.filter((p) => !p.resolvido),
    aceitos: (c?.meses ?? []).filter((m) => m.situacao === 'aceito'), total: div.length + semInvestimento.length + meses.length + antigos.length,
  }
}
