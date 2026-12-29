import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useStore } from '@pat/lib/store'
import { Valor, Vazio } from '@pat/components/ui'
import { SaldoAplicadoChart, type PontoAplicado } from '@pat/components/charts/Charts'
import { fmtMesAno, fmtPct, fmtPct2, nomeMes } from '@pat/lib/format'
import { chaveMes, mesAnterior, mesSeguinte } from '@pat-shared/types'
import { MESES_VALOR_ANTIGO, listaMeses, patrimonioEm, resumoMes } from '@pat-shared/calc'

const partes = (c: string): [number, number] => [Number(c.slice(0, 4)), Number(c.slice(5, 7))]
const CORES = { imovel: 'var(--s1)', veiculo: 'var(--s2)', investimento: 'var(--s3)', conta: 'var(--s4)', outro: 'var(--s5)' } as const
interface Item { id: string; nome: string; valor: number; cor: string; quando: string; antigo: boolean; compra?: boolean }

/** Quanto tenho, por que mudou e do que é feito. */
export function Dashboard() {
  const { base, ix, meses, ultimo, conferir } = useStore()
  const hoje = new Date()
  const refPadrao = ultimo ? chaveMes(...ultimo) : meses.ultimo
  const [ref, setRef] = useState(refPadrao)
  const [janela, setJanela] = useState<12 | 36 | 0>(12)
  const [ano, mes] = partes(ref)
  const [aa, ma] = mesAnterior(ano, mes)
  const [sa, sm] = mesSeguinte(ano, mes)

  const p = useMemo(() => patrimonioEm(base, ix, ano, mes), [base, ix, ano, mes])
  const ant = useMemo(() => patrimonioEm(base, ix, aa, ma), [base, ix, aa, ma])
  const r = useMemo(() => resumoMes(base, ix, ano, mes), [base, ix, ano, mes])

  const mudou = p.liquido != null && ant.liquido != null ? p.liquido - ant.liquido : null
  const aporte = r.aportesLiquidos
  const outros = mudou != null && r.resultado != null && aporte != null ? Math.round((mudou - r.resultado - aporte) * 100) / 100 : null

  const itens = useMemo<Item[]>(() => {
    const velho = (d: string) => ano * 12 + mes - (Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7))) >= MESES_VALOR_ANTIGO
    const out: Item[] = []
    for (const b of p.bensDetalhe) {
      if (!b.participacao) continue
      const d = b.avaliacao?.data ?? b.bem.dataAquisicao ?? ref
      const parte = b.bem.percentualPropriedade < 1 ? `, ${fmtPct(b.bem.percentualPropriedade)} meu` : ''
      out.push({ id: b.bem.id, nome: b.bem.nome + parte, valor: b.participacao, cor: CORES[b.bem.categoria], quando: d, antigo: velho(d), compra: !b.avaliacao })
    }
    const ativos = base.investimentos.map((i) => ({ i, pos: ix.posPorInv.get(i.id)?.get(ref) })).filter((x) => x.pos?.saldo)
    if (p.investimentosInfo.fonte === 'soma_ativos') for (const { i, pos } of ativos) out.push({ id: i.id, nome: i.nome, valor: pos!.saldo!, cor: CORES.investimento, quando: ref, antigo: false })
    else if (p.investimentos) out.push({ id: 'investimentos', nome: 'Investimentos', valor: p.investimentos, cor: CORES.investimento, quando: ref, antigo: false })
    for (const c of p.contasDetalhe) if (c.saldo) { const d = c.data ?? ref; out.push({ id: c.conta.id, nome: c.conta.nome, valor: c.saldo, cor: CORES.conta, quando: d, antigo: velho(d) }) }
    return out.sort((x, y) => y.valor - x.valor)
  }, [p, base, ix, ref, ano, mes])
  const dividas = p.dividasDetalhe.filter((d) => d.saldo && d.saldo.saldoDevedor)
  const soma = itens.reduce((s, i) => s + Math.max(i.valor, 0), 0)

  // saldo dos investimentos × dinheiro aplicado: a distância entre as linhas é o rendimento acumulado no período
  const { pontos, rendeu, desde } = useMemo(() => {
    const fim = ano * 12 + mes, ini = janela ? fim - janela + 1 : 0
    const ms = listaMeses(meses.primeiro, ref).filter(([a, m]) => a * 12 + m >= ini).map(([a, m]) => resumoMes(base, ix, a, m)).filter((m) => m.saldoFinal != null)
    let acum = 0
    const pontos: PontoAplicado[] = ms.map((m, i) => { if (i > 0 || (janela && m.resultado != null)) acum += m.resultado ?? 0; const aplicado = Math.round((m.saldoFinal! - acum) * 100) / 100; return { chave: chaveMes(m.ano, m.mes), saldo: m.saldoFinal!, aplicado, faixa: [aplicado, m.saldoFinal!] } })
    return { pontos, rendeu: acum, desde: ms[0] }
  }, [base, ix, meses.primeiro, ref, ano, mes, janela])

  // próximo mês a fechar: só depois que ele termina
  const aFechar = ultimo ? mesSeguinte(...ultimo) : null
  const podeFechar = aFechar && aFechar[0] * 12 + aFechar[1] < hoje.getFullYear() * 12 + hoje.getMonth() + 1

  if (!meses.comDados.size && !base.bens.length) return <Vazio>Ainda não há nada cadastrado. Comece por <Link className="underline" to="/patrimonio/investimentos">seus investimentos</Link> ou por <Link className="underline" to="/patrimonio/bens">bens, dívidas e contas</Link>.</Vazio>

  return (
    <div className="space-y-10 max-w-5xl">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{nomeMes(mes)} de {ano}</h1>
        <div className="flex gap-2">
          <button className="btn-ghost" aria-label="Mês anterior" disabled={ref <= meses.primeiro} onClick={() => setRef(chaveMes(aa, ma))}>‹</button>
          <button className="btn-ghost" aria-label="Próximo mês" disabled={ref >= refPadrao} onClick={() => setRef(chaveMes(sa, sm))}>›</button>
          <Link className={podeFechar ? 'btn-primary' : 'btn-ghost'} to="/patrimonio/atualizar">{podeFechar ? `Fechar ${nomeMes(aFechar[1]).toLowerCase()}` : 'Fechar mês'}</Link>
        </div>
      </header>

      <section className="flex flex-wrap items-end gap-x-16 gap-y-6">
        <div>
          <div className="text-ink-2">Patrimônio líquido</div>
          <div className="text-5xl font-semibold tracking-tight mt-1"><Valor v={p.liquido} vazio="sem fechamento" /></div>
        </div>
        {mudou != null && (
          <table className="text-[15px]"><tbody>
            {r.resultado != null && <Parcela nome="Rendeu no mês" v={r.resultado} nota={r.rentabilidade != null ? fmtPct2(r.rentabilidade) : undefined} />}
            {!!aporte && r.resultado != null && <Parcela nome={aporte > 0 ? 'Você aplicou' : 'Você resgatou'} v={aporte} />}
            {!!outros && <Parcela nome="Bens, contas e dívidas" v={outros} />}
            <tr><td className="pt-1.5 pr-6 border-t" style={{ borderColor: 'var(--border)' }}>Mudança desde {nomeMes(ma).toLowerCase()}</td><td className="pt-1.5 text-right border-t font-semibold" style={{ borderColor: 'var(--border)' }}><Valor v={mudou} sinal /></td></tr>
          </tbody></table>
        )}
      </section>

      {conferir.total > 0 && ref === refPadrao && <p className="-mt-4"><Link className="btn-link" to="/patrimonio/conferir">{conferir.total === 1 ? '1 item para conferir' : `${conferir.total} itens para conferir`}</Link></p>}

      {itens.length > 0 && (
        <section>
          <h2 className="titulo mb-3">Do que é feito</h2>
          <div className="flex gap-0.5 h-3.5 mb-2" role="img" aria-label={itens.map((i) => `${i.nome}: ${fmtPct(i.valor / soma)}`).join(', ')}>
            {itens.filter((i) => i.valor > 0).map((i, n, l) => <div key={i.id} style={{ flex: i.valor, minWidth: 3, background: i.cor, borderRadius: `${n === 0 ? 4 : 0}px ${n === l.length - 1 ? 4 : 0}px ${n === l.length - 1 ? 4 : 0}px ${n === 0 ? 4 : 0}px` }} />)}
          </div>
          <table className="data espacosa">
            <thead><tr><th>Item</th><th className="text-right">Valor</th><th className="text-right">Parte</th><th className="!pl-10">Valor de quando</th></tr></thead>
            <tbody>
              {itens.map((i) => (
                <tr key={i.id}><td><span aria-hidden className="inline-block w-2.5 h-2.5 rounded-sm mr-2.5" style={{ background: i.cor }} />{i.nome}</td><td className="text-right"><Valor v={i.valor} /></td><td className="text-right text-ink-2 tnum">{fmtPct(i.valor / soma)}</td>
                  <td className={`!pl-10 ${i.antigo ? 'text-resgate' : ''}`}>{fmtMesAno(...partes(i.quando))}{i.compra && ', preço de compra'}</td></tr>))}
              {dividas.map((d) => <tr key={d.divida.id}><td className="text-ink-2 !pl-7">Dívida: {d.divida.nome}</td><td className="text-right"><Valor v={-d.saldo!.saldoDevedor} /></td><td /><td className="!pl-10">{fmtMesAno(d.saldo!.ano, d.saldo!.mes)}</td></tr>)}
            </tbody>
          </table>
        </section>
      )}

      {pontos.length > 1 && (
        <section>
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <h2 className="titulo">Investimentos: {janela ? `em ${pontos.length} meses` : `desde ${fmtMesAno(desde.ano, desde.mes)}`}, <Valor v={Math.round(rendeu * 100) / 100} /> {rendeu >= 0 ? 'vieram de rendimento' : 'de rendimento'}</h2>
            <div className="flex gap-1 text-sm" role="group" aria-label="Período">{([[12, '12 meses'], [36, '3 anos'], [0, 'Tudo']] as const).map(([n, t]) => <button key={n} aria-pressed={janela === n} className={`px-2.5 py-1 rounded-md ${janela === n ? 'bg-surface-2 font-medium' : 'text-ink-2 hover:bg-surface-2'}`} onClick={() => setJanela(n)}>{t}</button>)}</div>
          </div>
          <SaldoAplicadoChart pontos={pontos} />
        </section>
      )}
    </div>
  )
}

function Parcela({ nome, v, nota }: { nome: string; v: number; nota?: string }) {
  return <tr><td className="py-0.5 pr-6 text-ink-2">{nome}{nota && <span className="text-muted"> ({nota})</span>}</td><td className="py-0.5 text-right"><Valor v={v} sinal /></td></tr>
}
