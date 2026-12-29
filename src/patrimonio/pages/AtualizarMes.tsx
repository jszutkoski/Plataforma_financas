import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useStore } from '@pat/lib/store'
import { api, type FechamentoCorpo } from '@pat/lib/api'
import { Valor, Campo, Aviso, Modal, Confirm } from '@pat/components/ui'
import { InvestimentoForm } from '@pat/components/InvestimentoForm'
import { fmtBRL, fmtData, fmtMesAno, fmtPct2, fmtQtd, nomeMes, parseValorBR } from '@pat/lib/format'
import { CATEGORIAS_COM_QUANTIDADE, MESES, TIPOS_ENTRADA, TIPOS_SAIDA, TIPO_MOV_LABEL, chaveMes, mesAnterior, mesSeguinte, type Investimento, type Movimentacao, type OrigemRecurso } from '@pat-shared/types'
import { listaMeses, rendimentoIncomum, resumoMes, saldoCarteira, vigenteNoMes, quantidadeAte, contaVigente, dividaVigente } from '@pat-shared/calc'

interface Linha {
  inv: Investimento
  saldo: string; quantidade: string; aplicacao: string; resgate: string; provento: string; origemRecurso: OrigemRecurso; encerrar: boolean; obs: string
  dataPosicao: string
}
const ultimoDia = (a: number, m: number) => `${chaveMes(a, m)}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`
const idMov = (a: number, m: number, inv: string, tipo: string) => `mov-fech-${a}-${String(m).padStart(2, '0')}-${inv}-${tipo}`
const num = (s: string): number | null => (s.trim() === '' ? null : parseValorBR(s))
const str = (v: number | null | undefined): string => (v == null ? '' : v.toLocaleString('pt-BR', { maximumFractionDigits: 8 }))
const r2 = (v: number) => Math.round(v * 100) / 100
/** + entrou no investimento, − saiu */
const sentido = (m: Movimentacao) => (m.valor == null || m.situacao === 'pendente' ? 0 : TIPOS_ENTRADA.includes(m.tipo) ? m.valor : TIPOS_SAIDA.includes(m.tipo) ? -m.valor : 0)

/**
 * Fechar o mês: o saldo de cada ativo. Aportes e resgates já vieram do Finanças; o rendimento é a conta que sobra.
 * O aporte líquido é sempre calculado das movimentações, então não há dois campos para o mesmo número.
 */
export function AtualizarMes() {
  const { base, ix, ultimo, recarregar, aviso, anos } = useStore()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const proximo = ultimo ? mesSeguinte(ultimo[0], ultimo[1]) : [new Date().getFullYear(), new Date().getMonth() + 1]
  const ano = Number(params.get('ano')) || proximo[0]
  const mes = Number(params.get('mes')) || proximo[1]
  const irPara = (a: number, m: number) => setParams(new URLSearchParams({ ano: String(a), mes: String(m) }))
  const k = chaveMes(ano, mes)
  const [aa, ma] = mesAnterior(ano, mes)

  const fech = ix.fechamentos.get(k) ?? null
  const fluxo = ix.fluxos.get(k) ?? null
  const ant = useMemo(() => saldoCarteira(base, ix, aa, ma), [base, ix, aa, ma])
  const consol = ix.consCarteira.get(k) ?? null
  // contas e dívidas que existiam neste mês (inclusive as encerradas/quitadas depois)
  const contasDoMes = base.contas.filter((c) => contaVigente(base, c, ano, mes))
  const dividasDoMes = base.dividas.filter((d) => dividaVigente(base, d, ano, mes))

  const [linhas, setLinhas] = useState<Linha[]>([])
  const [abertas, setAbertas] = useState<Set<string>>(new Set())
  const [totalCarteira, setTotalCarteira] = useState('')
  const [aporteTotal, setAporteTotal] = useState('')
  const [obs, setObs] = useState('')
  const [contas, setContas] = useState<Record<string, string>>({})
  const [dividas, setDividas] = useState<Record<string, string>>({})
  const [addInv, setAddInv] = useState(false)
  const [novoInv, setNovoInv] = useState(false)
  const [confirmar, setConfirmar] = useState(false)
  const [salvando, setSalvando] = useState(false)

  // monta as linhas: ativos vigentes (não encerrados antes do mês) + ativos com posição/movimentação no mês
  useEffect(() => {
    const ids = new Set<string>()
    for (const inv of base.investimentos) {
      const temPos = ix.posPorInv.get(inv.id)?.has(k)
      const temMov = (ix.movPorMes.get(k) ?? []).some((m) => m.investimentoId === inv.id)
      const vig = vigenteNoMes(ix, inv, ano, mes) && inv.situacao !== 'encerrado'
      if (temPos || temMov || vig || inv.dataEncerramento?.slice(0, 7) === k) ids.add(inv.id)
    }
    const movDo = (inv: string, tipo: string) => base.movimentacoes.find((m) => m.id === idMov(ano, mes, inv, tipo))
    setLinhas([...ids].map((id) => {
      const inv = ix.invPorId.get(id)!
      const p = ix.posPorInv.get(id)?.get(k)
      const ap = movDo(id, 'aplicacao'), re = movDo(id, 'resgate'), pr = movDo(id, 'provento')
      return { inv, saldo: str(p?.saldo), quantidade: str(p?.quantidade), aplicacao: str(ap?.valor), resgate: str(re?.valor), provento: str(pr?.valor), origemRecurso: ap?.origemRecurso ?? re?.origemRecurso ?? 'externo', encerrar: inv.dataEncerramento?.slice(0, 7) === k, obs: p?.observacoes ?? '', dataPosicao: p?.dataPosicao ?? ultimoDia(ano, mes) }
    }).sort((x, y) => x.inv.categoria.localeCompare(y.inv.categoria) || x.inv.nome.localeCompare(y.inv.nome)))
    setAbertas(new Set())
    setTotalCarteira(consol && consol.origem === 'manual' ? str(consol.saldo) : '')
    setAporteTotal(fluxo?.aportesLiquidos != null ? str(fluxo.aportesLiquidos) : '')
    setObs(fech?.observacoes ?? '')
    setContas(Object.fromEntries(base.contas.map((ct) => [ct.id, str(base.saldosConta.find((s) => s.contaId === ct.id && s.ano === ano && s.mes === mes)?.saldo)])))
    setDividas(Object.fromEntries(base.dividas.map((dv) => [dv.id, str(base.saldosDivida.find((s) => s.dividaId === dv.id && s.ano === ano && s.mes === mes)?.saldoDevedor)])))
  }, [base, ix, k, ano, mes, consol, fluxo, fech])

  const setL = (id: string, patch: Partial<Linha>) => setLinhas((ls) => ls.map((l) => (l.inv.id === id ? { ...l, ...patch } : l)))
  const prefixoFech = `mov-fech-${ano}-${String(mes).padStart(2, '0')}-`
  /** movimentações do mês que não foram digitadas nesta tela: as do Finanças e as detalhadas em Movimentações */
  const registradas = (inv: string): Movimentacao[] => (ix.movPorMes.get(k) ?? []).filter((m) => m.investimentoId === inv && !m.id.startsWith(prefixoFech))
  const digitado = (l: Linha) => (num(l.aplicacao) ?? 0) - (num(l.resgate) ?? 0)
  const antesDe = (l: Linha) => ix.posPorInv.get(l.inv.id)?.get(chaveMes(aa, ma))?.saldo ?? null

  // aporte do mês informado só no total (dados importados, sem movimentações): continua editável, mas só nesse caso
  const externasRegistradas = (ix.movPorMes.get(k) ?? []).filter((m) => !m.id.startsWith(prefixoFech) && m.origemRecurso === 'externo' && sentido(m) !== 0)
  const temExternas = externasRegistradas.length > 0 || linhas.some((l) => l.origemRecurso === 'externo' && digitado(l) !== 0)
  const soTotal = fluxo?.aportesLiquidos != null && !temExternas

  const somaSaldos = linhas.reduce((s, l) => s + (num(l.saldo) ?? 0), 0)
  const semSaldo = linhas.filter((l) => num(l.saldo) == null && !l.encerrar && num(l.quantidade) == null && l.inv.situacao === 'ativo')
  const fim = num(totalCarteira) ?? (linhas.length && !semSaldo.length ? somaSaldos : null)
  const liquido = r2(soTotal ? num(aporteTotal) ?? 0 : externasRegistradas.reduce((s, m) => s + sentido(m), 0) + linhas.reduce((s, l) => s + (l.origemRecurso === 'externo' ? digitado(l) : 0), 0))
  const rendeu = fim != null && ant.valor != null ? r2(fim - ant.valor - liquido + (fluxo?.ajuste ?? 0)) : null
  const base0 = (ant.valor ?? 0) + Math.max(liquido, 0)
  const pct = rendeu != null && base0 > 0 ? rendeu / base0 : null
  const historico = useMemo(() => listaMeses(chaveMes(ano - 1, mes), chaveMes(aa, ma)).map(([a, m]) => resumoMes(base, ix, a, m).rentabilidade).filter((x): x is number => x != null), [base, ix, ano, mes, aa, ma])
  const incomum = pct != null ? rendimentoIncomum(historico, pct) : null

  const salvar = async (status: 'rascunho' | 'confirmado') => {
    setSalvando(true)
    try {
      const corpo: FechamentoCorpo = { ano, mes, status, movimentacoesConfirmadas: status === 'confirmado' || (fech?.movimentacoesConfirmadas ?? false), observacoes: obs || null, posicoes: [], movimentacoes: [], excluirMovimentacoes: [], encerrar: [] }
      if (soTotal) corpo.fluxo = { aportesLiquidos: num(aporteTotal) }
      // havia um total digitado e agora há movimentações: vale a soma delas
      else if (fluxo?.aportesLiquidos != null && (fluxo.origem === 'manual' || fluxo.origem?.startsWith('financas'))) corpo.fluxo = { aportesLiquidos: null }
      for (const l of linhas) {
        const saldo = num(l.saldo), qtd = num(l.quantidade)
        if (saldo != null || qtd != null || l.encerrar) corpo.posicoes.push({ investimentoId: l.inv.id, saldo: l.encerrar && saldo == null ? 0 : saldo, quantidade: qtd, dataPosicao: l.dataPosicao || null, observacoes: l.obs || null, origem: 'manual', situacao: saldo == null && !l.encerrar ? 'pendente' : status === 'confirmado' ? 'confirmada' : 'informada' })
        else corpo.posicoes.push({ investimentoId: l.inv.id, saldo: null, quantidade: null })
        for (const [tipo, campo] of [['aplicacao', l.aplicacao], ['resgate', l.resgate], ['provento', l.provento]] as const) {
          const v = num(campo)
          const id = idMov(ano, mes, l.inv.id, tipo)
          const ex = base.movimentacoes.find((m) => m.id === id)
          if (v != null && v > 0) corpo.movimentacoes.push({ ...(ex ? { financasId: ex.financasId } : {}), id, investimentoId: l.inv.id, tipo, data: ultimoDia(ano, mes), valor: v, origemRecurso: tipo === 'provento' ? 'externo' : l.origemRecurso, foraDaPosicao: tipo === 'provento', origem: `fechamento:${k}`, situacao: 'confirmada', observacoes: 'Informado ao fechar o mês (data = último dia do mês).' })
          else if (ex) corpo.excluirMovimentacoes!.push(id)
        }
        if (l.encerrar) corpo.encerrar!.push({ investimentoId: l.inv.id, data: ultimoDia(ano, mes) })
      }
      // total da carteira, contas e dívidas vão no mesmo passo do fechamento: ou tudo é gravado, ou nada
      const tc = num(totalCarteira)
      corpo.totalCarteira = tc != null ? { saldo: tc } : consol && consol.origem === 'manual' ? { saldo: null } : null
      corpo.saldosConta = Object.entries(contas).flatMap(([contaId, v]) => { const s = num(v); return s != null ? [{ contaId, saldo: s }] : [] })
      corpo.saldosDivida = Object.entries(dividas).flatMap(([dividaId, v]) => { const s = num(v); return s != null ? [{ dividaId, saldo: s }] : [] })
      if (consol && consol.origem !== 'manual' && tc != null) corpo.motivo = 'total da carteira informado sobre valor importado'
      await api.fechamento(corpo)
      await recarregar()
      aviso(status === 'confirmado' ? `${nomeMes(mes)} fechado.` : 'Rascunho salvo.')
      if (status === 'confirmado') nav('/patrimonio')
    } catch (e) { aviso((e as Error).message, 'erro') } finally { setSalvando(false); setConfirmar(false) }
  }

  const candidatos = base.investimentos.filter((i) => !linhas.some((l) => l.inv.id === i.id))
  const ultimaConta = (id: string) => base.saldosConta.filter((s) => s.contaId === id && chaveMes(s.ano, s.mes) < k).sort((a, b) => b.ano * 12 + b.mes - (a.ano * 12 + a.mes))[0]?.saldo
  const ultimaDivida = (id: string) => base.saldosDivida.filter((s) => s.dividaId === id && s.data.slice(0, 7) < k).sort((a, b) => b.data.localeCompare(a.data))[0]?.saldoDevedor
  const futuro = ultimoDia(ano, mes) > new Date().toISOString().slice(0, 10)

  return (
    <div className="space-y-8 max-w-5xl">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{fech?.status === 'confirmado' ? 'Corrigir' : 'Fechar'} {nomeMes(mes).toLowerCase()} de {ano}</h1>
          {fech?.confirmadoEm && <p className="text-sm text-ink-2">Fechado em {fmtData(fech.confirmadoEm.slice(0, 10))}. O valor anterior fica no histórico.</p>}
        </div>
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={() => irPara(aa, ma)} aria-label="Mês anterior">‹</button>
          <select className="input !w-auto" value={mes} onChange={(e) => irPara(ano, Number(e.target.value))} aria-label="Mês">{MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          <select className="input !w-auto" value={ano} onChange={(e) => irPara(Number(e.target.value), mes)} aria-label="Ano">{[...new Set([...anos, ano, anos.at(-1)! + 1])].sort().map((a) => <option key={a} value={a}>{a}</option>)}</select>
          <button className="btn-ghost" onClick={() => irPara(...mesSeguinte(ano, mes))} aria-label="Próximo mês">›</button>
        </div>
      </header>

      {ant.valor == null && <Aviso tipo="alerta">{fmtMesAno(aa, ma)} não foi fechado, então o rendimento deste mês não pode ser calculado. O saldo pode ser registrado mesmo assim.</Aviso>}
      {futuro && <Aviso>Este mês ainda não terminou. Os lançamentos que você fizer no Finanças até o fim dele continuam entrando.</Aviso>}

      <section>
        <table className="data espacosa">
          <thead><tr><th>Ativo</th><th className="text-right">Saldo em {fmtMesAno(aa, ma)}</th><th className="text-right">Aportes e resgates</th><th className="text-right">Saldo em {fmtMesAno(ano, mes)}</th><th className="text-right">Rendeu</th><th /></tr></thead>
          <tbody>
            {linhas.map((l) => {
              const anterior = antesDe(l), regs = registradas(l.inv.id)
              const entrou = r2(regs.reduce((s, m) => s + sentido(m), 0) + digitado(l))
              const s = l.encerrar && num(l.saldo) == null ? 0 : num(l.saldo)
              const aberta = abertas.has(l.inv.id)
              const alternar = () => setAbertas((x) => { const n = new Set(x); if (n.has(l.inv.id)) n.delete(l.inv.id); else n.add(l.inv.id); return n })
              const nMov = regs.filter((m) => sentido(m) !== 0).length
              return (
                <Fragment key={l.inv.id}>
                  <tr>
                    <td><div className="font-medium">{l.inv.nome}</div>{l.inv.instituicao && !l.inv.nome.includes(l.inv.instituicao) && <div className="text-sm text-muted">{l.inv.instituicao}</div>}</td>
                    <td className="text-right"><Valor v={anterior} /></td>
                    <td className="text-right"><Valor v={entrou} sinal={entrou !== 0} />{nMov > 0 && <div className="text-xs text-muted">{nMov === 1 ? '1 lançamento' : `${nMov} lançamentos`}</div>}</td>
                    <td className="text-right"><input className="input !w-40 text-right tnum !text-base font-medium" inputMode="decimal" value={l.saldo} autoFocus={linhas[0] === l} onChange={(e) => setL(l.inv.id, { saldo: e.target.value })} placeholder="0,00" aria-label={`Saldo de ${l.inv.nome} em ${fmtMesAno(ano, mes)}`} /></td>
                    <td className="text-right"><Valor v={s != null && anterior != null ? r2(s - anterior - entrou) : null} sinal /></td>
                    <td className="text-right"><button className="btn-link" aria-expanded={aberta} onClick={alternar}>{aberta ? 'Menos' : 'Mais'}</button></td>
                  </tr>
                  {aberta && <tr><td colSpan={6} className="!p-0"><Detalhe l={l} regs={regs} set={(p) => setL(l.inv.id, p)} qAnt={quantidadeAte(ix, l.inv.id, aa, ma)} /></td></tr>}
                </Fragment>
              )
            })}
            {!linhas.length && <tr><td colSpan={6} className="text-ink-2 !py-6">Nenhum ativo neste mês.</td></tr>}
          </tbody>
        </table>
        <div className="flex gap-4 mt-2"><button className="btn-link" onClick={() => setNovoInv(true)}>Novo investimento</button>{candidatos.length > 0 && <button className="btn-link" onClick={() => setAddInv(true)}>Trazer um ativo encerrado</button>}</div>
      </section>

      {soTotal && <Campo rotulo="Aportes menos resgates do mês (R$)" dica="este mês só tem o total, sem as movimentações" className="max-w-sm"><input className="input tnum" inputMode="decimal" value={aporteTotal} onChange={(e) => setAporteTotal(e.target.value)} /></Campo>}

      {rendeu != null && (
        <section className={incomum?.incomum ? 'painel' : ''} style={incomum?.incomum ? { borderColor: 'var(--resgate)' } : undefined} aria-live="polite">
          <div className="text-ink-2">A carteira rendeu</div>
          <div className="text-3xl font-semibold tracking-tight"><Valor v={rendeu} sinal />{pct != null && <span className="text-lg font-normal text-ink-2 ml-3">{fmtPct2(pct)}</span>}</div>
          {incomum?.incomum && <p className="text-sm mt-2 max-w-prose">O habitual é perto de {fmtPct2(incomum.habitual)} por mês. Confira o saldo digitado e se falta algum aporte ou resgate no <Link className="underline" to="/financas/lancamentos">Finanças</Link>: um resgate esquecido aparece aqui como perda.</p>}
        </section>
      )}

      <section>
        <Mais titulo="Contas e dívidas" aberta={Object.values({ ...contas, ...dividas }).some(Boolean)}>
          <div className="grid sm:grid-cols-2 gap-x-8 gap-y-3 max-w-3xl">
            {contasDoMes.map((c) => <Campo key={c.id} rotulo={c.nome} dica="saldo"><input className="input text-right tnum" inputMode="decimal" value={contas[c.id] ?? ''} onChange={(e) => setContas({ ...contas, [c.id]: e.target.value })} placeholder={ultimaConta(c.id) != null ? `antes: ${fmtBRL(ultimaConta(c.id))}` : ''} /></Campo>)}
            {dividasDoMes.map((d) => <Campo key={d.id} rotulo={d.nome} dica="saldo devedor"><input className="input text-right tnum" inputMode="decimal" value={dividas[d.id] ?? ''} onChange={(e) => setDividas({ ...dividas, [d.id]: e.target.value })} placeholder={ultimaDivida(d.id) != null ? `antes: ${fmtBRL(ultimaDivida(d.id))}` : ''} /></Campo>)}
            {!contasDoMes.length && !dividasDoMes.length && <p className="text-sm text-ink-2">Nenhuma cadastrada.</p>}
          </div>
          <p className="text-sm text-muted mt-2">Em branco, vale o último saldo informado.</p>
        </Mais>
        <Mais titulo="Só sei o total da carteira" aberta={!!totalCarteira}>
          <Campo rotulo="Total da carteira (R$)" dica={consol && consol.origem !== 'manual' ? `importado: ${fmtBRL(consol.saldo)}` : 'usado no lugar da soma dos ativos'} className="max-w-sm"><input className="input text-right tnum" inputMode="decimal" value={totalCarteira} onChange={(e) => setTotalCarteira(e.target.value)} /></Campo>
        </Mais>
        <Mais titulo="Observações" aberta={!!obs}><textarea className="input max-w-3xl" rows={2} value={obs} onChange={(e) => setObs(e.target.value)} aria-label="Observações do mês" /></Mais>
      </section>

      <footer className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={salvando || fim == null} onClick={() => (incomum?.incomum || fech?.status === 'confirmado' ? setConfirmar(true) : void salvar('confirmado'))}>{fech?.status === 'confirmado' ? 'Salvar correção' : `Fechar ${nomeMes(mes).toLowerCase()}`}</button>
        {fech?.status !== 'confirmado' && <button className="btn-ghost" disabled={salvando} onClick={() => salvar('rascunho')}>Salvar rascunho</button>}
        {semSaldo.length > 0 && num(totalCarteira) == null && <span className="text-sm text-ink-2">Falta o saldo de {semSaldo.map((l) => l.inv.nome).join(', ')}.</span>}
      </footer>

      <Confirm aberto={confirmar} titulo={fech?.status === 'confirmado' ? 'Corrigir um mês fechado?' : 'Fechar com este rendimento?'} confirmar={fech?.status === 'confirmado' ? 'Salvar correção' : 'Fechar assim mesmo'} onCancelar={() => setConfirmar(false)} onConfirmar={() => void salvar('confirmado')}
        mensagem={<>A carteira fica com <Valor v={fim} /> em {fmtMesAno(ano, mes)}{rendeu != null && <> e rendimento de <Valor v={rendeu} sinal />{pct != null && ` (${fmtPct2(pct)})`}</>}.{fech?.status === 'confirmado' && ` O rendimento de ${fmtMesAno(...mesSeguinte(ano, mes))} é recalculado.`}</>} />
      <Modal aberto={addInv} titulo="Trazer um ativo encerrado" onFechar={() => setAddInv(false)} largura="max-w-md">
        <ul className="max-h-96 overflow-y-auto">{candidatos.map((i) => <li key={i.id}><button className="w-full text-left px-2 py-2 rounded hover:bg-surface-2" onClick={() => { setLinhas((ls) => [...ls, { inv: i, saldo: '', quantidade: '', aplicacao: '', resgate: '', provento: '', origemRecurso: 'externo', encerrar: false, obs: '', dataPosicao: ultimoDia(ano, mes) }]); setAddInv(false) }}>{i.nome}</button></li>)}</ul>
      </Modal>
      {novoInv && <InvestimentoForm onFechar={() => setNovoInv(false)} onSalvo={async () => { setNovoInv(false); await recarregar() }} />}
    </div>
  )
}

/** O que quase nunca é preciso: movimentações fora do Finanças, quantidade, proventos em conta, encerramento. */
function Detalhe({ l, regs, set, qAnt }: { l: Linha; regs: Movimentacao[]; set: (p: Partial<Linha>) => void; qAnt: number | null }) {
  const comQtd = CATEGORIAS_COM_QUANTIDADE.includes(l.inv.categoria)
  return (
    <div className="bg-surface-2 rounded-lg p-4 mb-2 space-y-4">
      {regs.length > 0 && <ul className="text-sm max-w-xl">{regs.map((m) => (
        <li key={m.id} className="flex gap-3 py-0.5"><span className="text-muted tnum w-12">{fmtData(m.data).slice(0, 5)}</span><span className="flex-1">{m.observacoes && m.financasId ? m.observacoes : TIPO_MOV_LABEL[m.tipo]}{m.financasId && <span className="text-muted"> · Finanças</span>}</span><Valor v={sentido(m) || m.valor} sinal={sentido(m) !== 0} /></li>))}</ul>}
      <div>
        <p className="text-sm text-ink-2 mb-2">Aporte ou resgate que não está no Finanças:</p>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Campo rotulo="Aplicou (R$)"><input className="input text-right tnum" inputMode="decimal" value={l.aplicacao} onChange={(e) => set({ aplicacao: e.target.value })} /></Campo>
          <Campo rotulo="Resgatou (R$)"><input className="input text-right tnum" inputMode="decimal" value={l.resgate} onChange={(e) => set({ resgate: e.target.value })} /></Campo>
          <Campo rotulo="De onde veio"><select className="input" value={l.origemRecurso} onChange={(e) => set({ origemRecurso: e.target.value as OrigemRecurso })}><option value="externo">conta (dinheiro novo)</option><option value="interno">outro investimento</option></select></Campo>
          <Campo rotulo="Proventos em conta (R$)"><input className="input text-right tnum" inputMode="decimal" value={l.provento} onChange={(e) => set({ provento: e.target.value })} /></Campo>
          {comQtd && <Campo rotulo="Quantidade" dica={qAnt != null ? `antes: ${fmtQtd(qAnt)}` : undefined}><input className="input text-right tnum" inputMode="decimal" value={l.quantidade} onChange={(e) => set({ quantidade: e.target.value })} /></Campo>}
          <Campo rotulo="Observação" className="col-span-2"><input className="input" value={l.obs} onChange={(e) => set({ obs: e.target.value })} /></Campo>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={l.encerrar} onChange={(e) => set({ encerrar: e.target.checked })} /> Vendi ou resgatei tudo neste mês</label>
    </div>
  )
}

function Mais({ titulo, aberta, children }: { titulo: string; aberta?: boolean; children: React.ReactNode }) {
  const [manual, setManual] = useState<boolean | null>(null)
  const on = manual ?? !!aberta
  return (
    <div className="linha !block"><button className="w-full text-left py-1" aria-expanded={on} onClick={() => setManual(!on)}><span aria-hidden className="inline-block w-4 text-muted">{on ? '▾' : '▸'}</span>{titulo}</button>{on && <div className="pt-3 pb-2 pl-4">{children}</div>}</div>
  )
}
