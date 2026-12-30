import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Lancamento, LancamentoInput } from '@fin-shared/types'
import { Link, useNavigate } from 'react-router'
import { useStore as usePat } from '@pat/lib/store'
import { useStore } from '@fin/lib/store'
import { usePeriodo } from '@fin/lib/periodo'
import { api } from '@fin/lib/api'
import { acumuladoComparado, anosDisponiveis, compararGastos, despesasIncomuns, diaDeCorte, gastosPorCategoriaAno, lancamentosPorSubcategoria, mesAnterior, mesesComDados, preverMes, resumoAno, resumoMes, type Previsao } from '@fin/lib/analytics'
import { fmtBRL, fmtPct, competencia, nomeMes, fmtData } from '@fin/lib/format'
import { PeriodoSelector } from '@fin/components/PeriodoSelector'
import { Card, Kpi, Vazio } from '@fin/components/ui'
import { AcumuladoComparadoChart, CategoriasBarras, MesesChart, AcumuladoChart, AnosChart } from '@fin/components/charts/Charts'
import { CORES } from '@fin/components/charts/common'
import { LancamentoForm } from '@fin/components/LancamentoForm'

export function Dashboard() {
  const { lancamentos } = useStore()
  const p = usePeriodo()
  const anos = useMemo(() => anosDisponiveis(lancamentos), [lancamentos])
  const meses = useMemo(() => mesesComDados(lancamentos, p.ano), [lancamentos, p.ano])
  const [novo, setNovo] = useState(false)
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{p.modo === 'mensal' ? competencia(p.ano, p.mes) : `Ano de ${p.ano}`}</h1>
        <button className="btn-primary" onClick={() => setNovo(true)}>Novo lançamento</button>
      </div>
      <PeriodoSelector anos={anos} ano={p.ano} mes={p.modo === 'mensal' ? p.mes : null} mesesComDados={meses} onAno={p.setAno} onMes={(m) => m && p.setMes(m)} modo={p.modo} onModo={p.setModo} />
      {p.modo === 'mensal' ? <Mensal /> : <Anual />}
      <LancamentoForm aberto={novo} onFechar={() => setNovo(false)} base={{ data: `${p.ano}-${String(p.mes).padStart(2, '0')}-01` }} />
    </div>
  )
}

const delta = (a: number, b: number | undefined | null) => (b && b !== 0 ? (a - b) / Math.abs(b) : null)

function Mensal() {
  const { lancamentos: L, recorrencias, recarregar, aviso } = useStore()
  const { conferir } = usePat()
  const { ano, mes } = usePeriodo()
  const nav = useNavigate()
  const [cat, setCat] = useState<string | null>(null)
  const [editar, setEditar] = useState<Lancamento | null>(null)
  const secaoCat = useRef<HTMLElement>(null)
  const [lancar, setLancar] = useState<Partial<LancamentoInput> | null>(null)
  const p = mesAnterior(ano, mes)
  const r = useMemo(() => resumoMes(L, ano, mes), [L, ano, mes])
  const corte = useMemo(() => diaDeCorte(L, ano, mes), [L, ano, mes])
  const prev = useMemo(() => (corte != null ? preverMes(L, recorrencias, ano, mes, corte) : null), [L, recorrencias, ano, mes, corte])
  const comp = useMemo(() => compararGastos(L, ano, mes, corte), [L, ano, mes, corte])
  const detalhe = useMemo(() => (cat ? compararGastos(L, ano, mes, corte, cat) : comp), [L, ano, mes, corte, cat, comp])
  const itens = useMemo(() => (cat ? lancamentosPorSubcategoria(L, ano, mes, corte, cat) : null), [L, ano, mes, corte, cat])
  const pontos = useMemo(() => acumuladoComparado(L, ano, mes, corte, prev?.gastosPrevistos ?? null), [L, ano, mes, corte, prev])
  const incomuns = useMemo(() => despesasIncomuns(L, ano, mes, r.renda), [L, ano, mes, r.renda])
  useEffect(() => setCat(null), [ano, mes])
  // clique numa categoria do fim da tabela: o título da lista não pode ficar acima da tela
  useEffect(() => { const s = secaoCat.current; if (cat && s && s.getBoundingClientRect().top < 0) s.scrollIntoView() }, [cat])

  if (!r.temDados) return <Vazio>Nenhum lançamento em {competencia(ano, mes)}.</Vazio>

  const temAnterior = comp.anterior > 0
  const dif = comp.atual - comp.anterior
  const nomeAnt = nomeMes(p.mes).toLowerCase()
  const maior = Math.max(...detalhe.linhas.map((l) => l.atual), 1)
  const liquidoInvest = r.resgates - r.aportes
  const comp2 = `${ano}-${String(mes).padStart(2, '0')}`
  const lancarConta = async (f: Previsao['faltam'][number]) => {
    if (f.recorrencia) {
      const x = f.recorrencia
      setLancar({ data: diaNoMes(comp2, x.dia), descricao: x.descricao, tipo: x.tipo, valor: x.valor, grupo: x.grupo, categoria: x.categoria, subcategoria: x.subcategoria, conta: x.conta, formaPagamento: x.formaPagamento, recorrenciaId: x.id })
    } else if (f.conta) setLancar({ data: diaNoMes(comp2, f.conta.dia), descricao: f.conta.descricao, tipo: 'despesa', valor: f.conta.valor, grupo: f.conta.grupo, categoria: f.conta.categoria, subcategoria: f.conta.subcategoria })
  }
  const gerar = async () => { try { const g = await api.gerarRecorrencias(ano, mes); await recarregar(); aviso(`${g.criados} lançamento(s) gerado(s).`) } catch (e) { aviso((e as Error).message, 'erro') } }

  return (
    <div className="space-y-10">
      <section className="flex flex-wrap items-end gap-x-16 gap-y-6">
        <div>
          <div className="text-ink-2">{prev ? (prev.saldoPrevisto >= 0 ? 'Deve sobrar no mês' : 'Deve faltar no mês') : r.saldo >= 0 ? 'Sobrou no mês' : 'Faltou no mês'}</div>
          <div className={`text-5xl font-semibold tracking-tight mt-1 tnum ${(prev?.saldoPrevisto ?? r.saldo) < 0 ? 'text-bad' : ''}`}>{fmtBRL(Math.abs(prev?.saldoPrevisto ?? r.saldo))}</div>
        </div>
        <table className="text-[15px] tnum"><tbody>
          <Parcela nome="Renda líquida" nota={r.deducoes ? `bruta ${fmtBRL(r.receitaBruta)}` : undefined} v={r.renda} />
          {!!prev?.rendaAGerar && <Parcela nome="Renda recorrente a gerar" v={prev.rendaAGerar} acao={<button className="btn-link ml-2" onClick={gerar}>gerar</button>} />}
          <Parcela nome={corte != null ? `Gasto até o dia ${corte}` : 'Gastos'} v={-r.gastos} />
          {!!prev?.totalFaltam && <Parcela nome="Contas que ainda faltam" v={-prev.totalFaltam} />}
          {!!prev?.restante && <Parcela nome="Dia a dia até o fim do mês" nota="estimativa" v={-prev.restante} />}
          {!!liquidoInvest && <Parcela nome={liquidoInvest > 0 ? 'Resgatado dos investimentos' : 'Aplicado em investimentos'} v={liquidoInvest} />}
        </tbody></table>
      </section>

      <div className="grid xl:grid-cols-[3fr_2fr] gap-x-12 gap-y-8">
        <section className="min-w-0">
          <h2 className="titulo mb-3">{!temAnterior ? 'Gasto acumulado' : Math.abs(dif) < 1 ? `Mesmo gasto de ${nomeAnt}` : `${fmtBRL(Math.abs(dif))} a ${dif < 0 ? 'menos' : 'mais'} que em ${nomeAnt}${corte != null ? ', no mesmo dia' : ''}`}</h2>
          <AcumuladoComparadoChart pontos={pontos} nome={nomeMes(mes)} nomeAnterior={nomeMes(p.mes)} />
        </section>
        <div className="space-y-8 min-w-0">
          {!!prev?.faltam.length && (
            <section>
              <h2 className="titulo mb-1">Todo mês tem, em {nomeMes(mes).toLowerCase()} ainda não</h2>
              <ul>{prev.faltam.map((f) => <li key={f.recorrencia?.id ?? `${f.conta?.categoria}|${f.conta?.subcategoria}`} className="linha !flex-nowrap"><span className="flex-1 min-w-0 truncate">{f.nome}</span><span className="tnum">{fmtBRL(f.valor)}</span><button className="btn-link" onClick={() => lancarConta(f)}>Lançar</button></li>)}</ul>
            </section>
          )}
          {incomuns.length > 0 && (
            <section>
              <h2 className="titulo mb-1">Fora do habitual</h2>
              <ul>{incomuns.map((l) => <li key={l.id} className="linha !flex-nowrap"><button className="flex-1 min-w-0 truncate text-left underline decoration-dotted" onClick={() => nav(`/financas/lancamentos?id=${l.id}`)}>{l.descricao}</button><span className="text-sm text-muted">{fmtData(l.data).slice(0, 5)}</span><span className="tnum">{fmtBRL(l.valor)}</span></li>)}</ul>
            </section>
          )}
          {conferir.total > 0 && <p className="text-sm text-ink-2">No Patrimônio, <Link className="btn-link" to="/patrimonio/conferir">{conferir.total === 1 ? '1 item' : `${conferir.total} itens`} para conferir</Link>.</p>}
        </div>
      </div>

      <section ref={secaoCat} className="scroll-mt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
          <h2 className="titulo">{cat ?? 'Para onde foi'}</h2>
          {cat && <div className="flex gap-4"><Link className="btn-link" to={`/financas/tendencias?${new URLSearchParams({ cat })}`}>Ver tendência</Link><button className="btn-link" onClick={() => setCat(null)}>Todas as categorias</button></div>}
        </div>
        <table className="data espacosa">
          <thead><tr><th className="w-56">{cat ? 'Lançamento' : 'Categoria'}</th><th /><th className="text-right">{corte != null ? `Até o dia ${corte}` : nomeMes(mes)}</th>{temAnterior && <><th className="text-right">{nomeMes(p.mes)}{corte != null && ', mesmo dia'}</th><th className="text-right">Diferença</th></>}</tr></thead>
          <tbody>
            {detalhe.linhas.map((l) => (
              <Fragment key={l.nome}>
              <tr className={cat ? 'font-semibold' : 'cursor-pointer'} onClick={cat ? undefined : () => setCat(l.nome)}>
                <td>{cat ? l.nome : <button className="text-left hover:underline" onClick={() => setCat(l.nome)}>{l.nome}</button>}</td>
                <td className="w-[36%] !pr-6"><div aria-hidden style={{ height: 11, width: `${Math.max(0, (l.atual / maior) * 100)}%`, background: 'var(--gastos)', borderRadius: '0 4px 4px 0' }} /></td>
                <td className="text-right tnum">{fmtBRL(l.atual)}</td>
                {temAnterior && <><td className="text-right tnum text-ink-2">{fmtBRL(l.anterior)}</td><td className={`text-right tnum ${Math.abs(l.delta) >= Math.max(100, comp.anterior * 0.02) ? 'font-semibold' : 'text-ink-2'}`}>{Math.abs(l.delta) < 0.01 ? 'igual' : `${l.delta > 0 ? '+' : '−'}${fmtBRL(Math.abs(l.delta))}`}</td></>}
              </tr>
              {itens?.get(l.nome)?.map((x) => (
                <tr key={x.id} className="cursor-pointer item" onClick={() => setEditar(x)}>
                  <td colSpan={2} className="!pl-6"><span className="inline-block w-14 text-muted tnum">{x.diaConhecido ? fmtData(x.data).slice(0, 5) : ''}</span><button className="text-left hover:underline">{x.descricao}</button>{x.parcela && x.totalParcelas ? <span className="text-muted"> · {x.parcela}/{x.totalParcelas}</span> : null}{x.observacoes && <span className="text-sm text-muted"> · {x.observacoes}</span>}</td>
                  <td className="text-right tnum text-ink-2">{fmtBRL(x.valor)}</td>{temAnterior && <td colSpan={2} />}
                </tr>))}
              </Fragment>))}
            <tr className="font-semibold"><td>Total</td><td /><td className="text-right tnum">{fmtBRL(detalhe.atual)}</td>{temAnterior && <><td className="text-right tnum">{fmtBRL(detalhe.anterior)}</td><td className="text-right tnum">{`${detalhe.atual >= detalhe.anterior ? '+' : '−'}${fmtBRL(Math.abs(detalhe.atual - detalhe.anterior))}`}</td></>}</tr>
          </tbody>
        </table>
        {cat && !itens?.size && <p className="text-sm text-muted mt-2">Nenhum lançamento em {nomeMes(mes).toLowerCase()}.</p>}
        {!cat && <p className="text-sm text-muted mt-2">Fixas {fmtBRL(r.porGrupo.Fixas)} · variáveis {fmtBRL(r.gastos - (r.porGrupo.Fixas ?? 0))}</p>}
      </section>
      <LancamentoForm aberto={!!lancar} onFechar={() => setLancar(null)} base={lancar} />
      <LancamentoForm aberto={!!editar} onFechar={() => setEditar(null)} editar={editar} />
    </div>
  )
}

const diaNoMes = (comp: string, dia: number) => `${comp}-${String(Math.min(dia || 1, new Date(Number(comp.slice(0, 4)), Number(comp.slice(5, 7)), 0).getDate())).padStart(2, '0')}`

function Parcela({ nome, v, nota, acao }: { nome: string; v: number; nota?: string; acao?: ReactNode }) {
  return <tr><td className="py-0.5 pr-6 text-ink-2">{nome}{nota && <span className="text-muted"> ({nota})</span>}{acao}</td><td className="py-0.5 text-right whitespace-nowrap">{v < 0 ? '−' : ''}{fmtBRL(Math.abs(v))}</td></tr>
}

function Anual() {
  const { lancamentos: L } = useStore()
  const { ano, irPara } = usePeriodo()
  const ra = useMemo(() => resumoAno(L, ano), [L, ano])
  const anos = useMemo(() => anosDisponiveis(L), [L])
  const cats = useMemo(() => gastosPorCategoriaAno(L, ano, 'categoria'), [L, ano])
  const subs = useMemo(() => gastosPorCategoriaAno(L, ano, 'subcategoria'), [L, ano])
  const comparacao = useMemo(() => anos.map((a) => { const r = resumoAno(L, a); return { ano: a, Renda: r.totais.renda, Gastos: r.totais.gastos, Investimentos: r.totais.aportes, meses: r.mesesComDados, mediaGastos: r.medias.gastos, mediaRenda: r.medias.renda } }), [L, anos])
  const anterior = useMemo(() => (anos.includes(ano - 1) ? resumoAno(L, ano - 1) : null), [L, anos, ano])
  if (!ra.mesesComDados) return <Card><Vazio>Nenhum lançamento em {ano}.</Vazio></Card>
  const t = ra.totais
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi rotulo={`Renda líquida (${ra.mesesComDados} meses)`} valor={t.renda} cor={CORES.renda} sub={`média ${fmtBRL(ra.medias.renda)}/mês`} delta={anterior ? delta(ra.medias.renda, anterior.medias.renda) : null} deltaRotulo={`média vs. ${ano - 1}`} />
        <Kpi rotulo="Gastos" valor={t.gastos} cor={CORES.gastos} sub={`média ${fmtBRL(ra.medias.gastos)}/mês · ${fmtPct(t.renda ? t.gastos / t.renda : 0)} da renda`} delta={anterior ? delta(ra.medias.gastos, anterior.medias.gastos) : null} deltaRotulo={`média vs. ${ano - 1}`} invertido />
        <Kpi rotulo="Investimentos" valor={t.aportes} cor={CORES.invest} sub={`${fmtPct(t.renda ? t.aportes / t.renda : 0)} da renda${t.resgates ? ` · resgates ${fmtBRL(t.resgates)}` : ''}`} />
        <Kpi rotulo="Saldo acumulado" valor={t.saldo} cor={CORES.saldo} sub={`média ${fmtBRL(ra.medias.saldo)}/mês`} />
      </div>
      <Card title="Mês a mês" subtitle="Clique em um mês para abrir a visão mensal">
        <MesesChart meses={ra.meses} onClickMes={(m) => irPara(ano, m)} />
        <div className="overflow-x-auto mt-3">
          <table className="data min-w-[720px]">
            <thead><tr><th>Mês</th><th className="text-right">Renda</th><th className="text-right">Gastos</th><th className="text-right">Fixas</th><th className="text-right">Variáveis</th><th className="text-right">Investimentos</th><th className="text-right">Resgates</th><th className="text-right">Saldo</th><th className="text-right">% gasto</th></tr></thead>
            <tbody>
              {ra.meses.map((m) => (
                <tr key={m.mes} className={m.temDados ? 'cursor-pointer' : 'text-muted'} onClick={() => m.temDados && irPara(ano, m.mes)}>
                  <td>{nomeMes(m.mes)}</td>
                  {m.temDados ? (<>
                    <td className="text-right tnum">{fmtBRL(m.renda)}</td><td className="text-right tnum">{fmtBRL(m.gastos)}</td>
                    <td className="text-right tnum text-muted">{fmtBRL(m.porGrupo.Fixas)}</td><td className="text-right tnum text-muted">{fmtBRL((m.porGrupo['Variáveis'] ?? 0) + (m.porGrupo.Extras ?? 0) + (m.porGrupo.Adicionais ?? 0))}</td>
                    <td className="text-right tnum">{fmtBRL(m.aportes)}</td><td className="text-right tnum">{m.resgates ? fmtBRL(m.resgates) : '—'}</td>
                    <td className={`text-right tnum font-medium ${m.saldo < 0 ? 'text-bad' : ''}`}>{fmtBRL(m.saldo)}</td><td className="text-right tnum">{fmtPct(m.pctComprometido)}</td>
                  </>) : <td colSpan={8} className="text-xs">sem lançamentos</td>}
                </tr>
              ))}
              <tr className="font-semibold"><td>Total</td><td className="text-right tnum">{fmtBRL(t.renda)}</td><td className="text-right tnum">{fmtBRL(t.gastos)}</td><td className="text-right tnum">{fmtBRL(t.porGrupo.Fixas)}</td><td className="text-right tnum">{fmtBRL(t.gastos - t.porGrupo.Fixas)}</td><td className="text-right tnum">{fmtBRL(t.aportes)}</td><td className="text-right tnum">{fmtBRL(t.resgates)}</td><td className="text-right tnum">{fmtBRL(t.saldo)}</td><td className="text-right tnum">{fmtPct(t.renda ? t.gastos / t.renda : 0)}</td></tr>
              <tr className="text-muted"><td>Média mensal</td><td className="text-right tnum">{fmtBRL(ra.medias.renda)}</td><td className="text-right tnum">{fmtBRL(ra.medias.gastos)}</td><td /><td /><td className="text-right tnum">{fmtBRL(ra.medias.aportes)}</td><td /><td className="text-right tnum">{fmtBRL(ra.medias.saldo)}</td><td /></tr>
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Evolução acumulada no ano"><AcumuladoChart meses={ra.meses} /></Card>
        <Card title="Categorias com maior impacto no ano"><CategoriasBarras itens={cats} total={t.gastos} max={8} /></Card>
        <Card title="Subcategorias com maior impacto no ano"><CategoriasBarras itens={subs} total={t.gastos} max={10} /></Card>
        <Card title="Comparação entre anos" subtitle="Totais do ano; anos incompletos indicados pela quantidade de meses">
          {anos.length < 2 ? <Vazio>Apenas um ano com dados.</Vazio> : (<>
            <AnosChart dados={comparacao} />
            <table className="data mt-2"><thead><tr><th>Ano</th><th className="text-right">Meses</th><th className="text-right">Renda média/mês</th><th className="text-right">Gastos médios/mês</th></tr></thead>
              <tbody>{comparacao.map((c) => <tr key={c.ano} className={c.ano === ano ? 'font-semibold' : ''}><td>{c.ano}</td><td className="text-right tnum">{c.meses}</td><td className="text-right tnum">{fmtBRL(c.mediaRenda)}</td><td className="text-right tnum">{fmtBRL(c.mediaGastos)}</td></tr>)}</tbody></table>
          </>)}
        </Card>
      </div>
    </>
  )
}
