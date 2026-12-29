import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useStore } from '@pat/lib/store'
import { useStore as useFin } from '@fin/lib/store'
import { api } from '@pat/lib/api'
import { api as apiFin } from '@fin/lib/api'
import { Campo, Modal, Valor, Vazio } from '@pat/components/ui'
import { fmtBRL, fmtData, fmtMesAno, fmtPct2, fmtSinal, hojeISO, nomeMes, parseValorBR } from '@pat/lib/format'
import { MESES_CURTO, TIPO_MOV_LABEL, chaveMes, mesAnterior, type MesConciliacao } from '@pat-shared/types'
import { resumoMes, rendimentoIncomum, saldoCarteira, type Divergencia, type ValorAntigo } from '@pat-shared/calc'

const mesExtenso = (ano: number, mes: number) => `${nomeMes(mes)} de ${ano}`
const reais = (v: number) => fmtSinal(v)

/** Uma lista só com o que pede decisão. Cada opção mostra o rendimento que ela implica, para ficar claro qual faz sentido. */
export function Conferir() {
  const { base, ix, conferir, conciliacao, aviso, recarregar } = useStore()
  const fin = useFin()
  const [ocupado, setOcupado] = useState(false)
  const [valorDe, setValorDe] = useState<ValorAntigo | null>(null)
  const { divergencias, semInvestimento, meses, antigos, pequenas, anotacoes, aceitos, total } = conferir

  /** Grava e recarrega os dois lados. Um clique por vez. */
  const agir = async (fn: () => Promise<unknown>, ok: string) => {
    if (ocupado) return
    setOcupado(true)
    try { await fn(); await Promise.all([recarregar(), fin.recarregar()]); aviso(ok) } catch (e) { aviso((e as Error).message, 'erro') } finally { setOcupado(false) }
  }

  // rentabilidades já apuradas: servem para dizer qual hipótese é a mais provável
  const historico = useMemo(() => base.fechamentos.map((f) => ({ k: chaveMes(f.ano, f.mes), r: resumoMes(base, ix, f.ano, f.mes).rentabilidade })).filter((x): x is { k: string; r: number } => x.r != null).sort((a, b) => a.k.localeCompare(b.k)), [base, ix])
  /** Rendimento do mês se o aporte líquido fosse `liq`, e a distância até o rendimento habitual. */
  const hipotese = (ano: number, mes: number, liq: number) => {
    const ini = saldoCarteira(base, ix, ...mesAnterior(ano, mes)).valor, fim = saldoCarteira(base, ix, ano, mes).valor
    if (ini == null || fim == null) return null
    const valor = Math.round((fim - ini - liq) * 100) / 100
    const den = ini + Math.max(liq, 0)
    const pct = den > 0 ? valor / den : null
    const perto = [...historico].filter((h) => h.k !== chaveMes(ano, mes)).sort((a, b) => Math.abs(idade(a.k, ano, mes)) - Math.abs(idade(b.k, ano, mes))).slice(0, 12).map((h) => h.r)
    const { habitual } = rendimentoIncomum(perto, pct ?? 0)
    return { valor, pct, dist: habitual != null && pct != null ? Math.abs(pct - habitual) : null }
  }

  return (
    <div className="space-y-8 max-w-5xl">
      <header>
        <h1 className="text-2xl font-semibold">{total === 0 ? 'Tudo conferido' : total === 1 ? '1 item para conferir' : `${total} itens para conferir`}</h1>
        <p className="text-sm text-ink-2 mt-1">{total === 0 ? 'Finanças e Patrimônio estão de acordo.' : 'O resto confere ou está fora do período acompanhado.'}</p>
      </header>

      {divergencias.map((d) => <Sentido key={chaveMes(d.ano, d.mes)} d={d} hipotese={hipotese} ocupado={ocupado} agir={agir} />)}

      {semInvestimento.length > 0 && (
        <section className="painel space-y-3">
          <div><h2 className="titulo">A qual investimento pertencem?</h2><p className="text-sm text-ink-2 mt-1">Aportes e resgates do Finanças que podem ser de mais de um ativo.</p></div>
          <ul>{semInvestimento.map((l) => (
            <li key={l.id} className="linha">
              <div className="flex-1 min-w-0"><strong className="font-medium">{l.descricao}</strong><div className="text-sm text-ink-2">{fmtData(l.data)} · {l.tipo === 'investimento' ? 'aporte' : 'resgate'} de <Valor v={l.valor} />{l.subcategoria && ` · ${l.subcategoria}`}</div></div>
              <select className="input !w-60" defaultValue="" disabled={ocupado} aria-label={`Investimento de ${l.descricao}`} onChange={(e) => { const id = e.target.value; if (id) void agir(() => apiFin.definirInvestimento(l.id, id), 'Movimentação criada no Patrimônio.') }}>
                <option value="">Escolher…</option>{base.investimentos.filter((i) => i.situacao === 'ativo').map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
              </select>
            </li>))}</ul>
        </section>
      )}

      {meses.map((m) => <MesDiferente key={chaveMes(m.ano, m.mes)} m={m} hipotese={hipotese} ocupado={ocupado} agir={agir} integrado={!!conciliacao?.inicioIntegracao && chaveMes(m.ano, m.mes) >= conciliacao.inicioIntegracao} />)}

      {antigos.length > 0 && (
        <section>
          <h2 className="titulo mb-1">Valores antigos</h2>
          <ul>{antigos.map((v) => (
            <li key={v.chave} className="linha">
              <div className="flex-1 min-w-0"><strong className="font-medium">{v.nome}</strong>
                <div className="text-sm text-ink-2"><Valor v={v.valor} />{v.aquisicao ? ', preço de compra de ' : ' em '}{fmtMesAno(Number(v.desde.slice(0, 4)), Number(v.desde.slice(5, 7)))}</div></div>
              <button className="btn-ghost" disabled={ocupado} onClick={() => agir(() => api.aceitar([{ chave: v.chave, valorA: v.valor, valorB: null }]), 'Certo. Volto a perguntar daqui a um ano, ou se o valor mudar.')}>Ainda vale</button>
              <button className="btn-ghost" disabled={ocupado} onClick={() => setValorDe(v)}>{v.tipo === 'bem' ? 'Informar valor atual' : 'Informar saldo atual'}</button>
            </li>))}</ul>
        </section>
      )}

      {conciliacao?.inicio && <Calendario inicio={conciliacao.inicio} meses={conciliacao.meses} pendentes={new Set([...divergencias, ...meses, ...pequenas].map((m) => chaveMes(m.ano, m.mes)))} />}

      {(pequenas.length > 0 || anotacoes.length > 0 || aceitos.length > 0) && (
        <section>
          {pequenas.length > 0 && (
            <Dobra titulo={pequenas.length === 1 ? '1 mês com diferença pequena' : `${pequenas.length} meses com diferença pequena`} acao={<button className="btn-link" disabled={ocupado} onClick={() => agir(() => api.aceitar(pequenas.map((m) => ({ chave: `conc:${chaveMes(m.ano, m.mes)}`, valorA: m.liquido, valorB: m.aporte }))), 'Diferenças aceitas.')}>{pequenas.length === 1 ? 'Aceitar' : 'Aceitar todos'}</button>}>
              <TabelaMeses meses={pequenas} />
            </Dobra>
          )}
          {anotacoes.length > 0 && (
            <Dobra titulo={anotacoes.length === 1 ? '1 anotação da importação' : `${anotacoes.length} anotações da importação`} acao={<button className="btn-link" disabled={ocupado} onClick={() => agir(() => api.arquivarPendencias(), 'Anotações arquivadas.')}>Arquivar todas</button>}>
              <ul className="text-sm space-y-1">{anotacoes.map((p) => <li key={p.id}>{p.descricao}<span className="text-muted"> · {p.motivo}</span></li>)}</ul>
            </Dobra>
          )}
          {aceitos.length > 0 && (
            <Dobra titulo={aceitos.length === 1 ? '1 diferença aceita' : `${aceitos.length} diferenças aceitas`}>
              <TabelaMeses meses={aceitos} acao={(m) => <button className="btn-link" disabled={ocupado} onClick={() => agir(() => api.desfazerAceite(`conc:${chaveMes(m.ano, m.mes)}`), 'De volta à lista.')}>Reabrir</button>} />
            </Dobra>
          )}
        </section>
      )}

      {valorDe && <NovoValor item={valorDe} onFechar={() => setValorDe(null)} onSalvar={(fn) => { setValorDe(null); void agir(fn, 'Valor atualizado.') }} />}
    </div>
  )
}

const idade = (k: string, ano: number, mes: number) => Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7)) - (ano * 12 + mes)
type Hipotese = (ano: number, mes: number, liq: number) => { valor: number; pct: number | null; dist: number | null } | null
type Agir = (fn: () => Promise<unknown>, ok: string) => Promise<void>

/** Uma das versões possíveis de um mês, com o rendimento que ela implica. */
function Opcao({ titulo, h, provavel, children }: { titulo: string; h: ReturnType<Hipotese>; provavel: boolean; children: ReactNode }) {
  return (
    <div className="rounded-xl border p-4 flex flex-col gap-3" style={{ borderColor: provavel ? 'var(--renda)' : 'var(--border)' }}>
      <div className="flex-1">
        <div className="font-medium">{titulo}</div>
        {h && <div className="text-sm text-ink-2">o mês rendeu <Valor v={h.valor} sinal />{h.pct != null && `, ou ${fmtPct2(h.pct)}`}</div>}
        {provavel && <div className="text-sm text-renda">mais provável, pelo rendimento habitual</div>}
      </div>
      {children}
    </div>
  )
}
/** A hipótese claramente mais próxima do rendimento habitual (1, 2) ou nenhuma (0). */
const maisProvavel = (a: ReturnType<Hipotese>, b: ReturnType<Hipotese>): 0 | 1 | 2 => (a?.dist == null || b?.dist == null || Math.abs(a.dist - b.dist) < 0.005 ? 0 : a.dist < b.dist ? 1 : 2)

function Sentido({ d, hipotese, ocupado, agir }: { d: Divergencia; hipotese: Hipotese; ocupado: boolean; agir: Agir }) {
  const hi = hipotese(d.ano, d.mes, d.informado), hm = hipotese(d.ano, d.mes, d.movimentado)
  const p = maisProvavel(hi, hm)
  const t = d.trocar
  const era = t && (t.tipo === 'resgate' || t.tipo === 'venda') ? 'resgate' : 'aplicação', seria = era === 'resgate' ? 'aplicação' : 'resgate'
  return (
    <section className="painel space-y-4">
      <div>
        <h2 className="titulo">{mesExtenso(d.ano, d.mes)}: {t ? `foi ${seria} ou ${era}?` : 'qual aporte está certo?'}</h2>
        <p className="text-sm text-ink-2 mt-1">O aporte informado no total foi <Valor v={d.informado} sinal />, mas as movimentações somam <Valor v={d.movimentado} sinal />.{d.saldoInicial != null && d.saldoFinal != null && <> O saldo foi de <Valor v={d.saldoInicial} /> para <Valor v={d.saldoFinal} />.</>}</p>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <Opcao titulo={t ? `Se foi ${seria}` : 'Se vale o total informado'} h={hi} provavel={p === 1}>
          {t ? <button className={p === 2 ? 'btn-ghost' : 'btn-primary'} disabled={ocupado} onClick={() => agir(() => api.trocarSentido(t.id), `Movimentação corrigida para ${seria}.`)}>Corrigir para {seria}</button>
            : <Link className="btn-ghost" to={`/patrimonio/atualizar?ano=${d.ano}&mes=${d.mes}`}>Abrir o mês e corrigir</Link>}
        </Opcao>
        <Opcao titulo={t ? `Se foi ${era}` : 'Se valem as movimentações'} h={hm} provavel={p === 2}>
          <button className={p === 2 ? 'btn-primary' : 'btn-ghost'} disabled={ocupado} onClick={() => agir(() => api.atualizar('fluxosConsolidados', `fc-${chaveMes(d.ano, d.mes)}`, { aportesLiquidos: d.movimentado, motivo: 'conferido em Conferir' }), 'Aporte do mês corrigido.')}>{t ? `Manter ${era}` : 'Usar as movimentações'}</button>
        </Opcao>
      </div>
    </section>
  )
}

function MesDiferente({ m, hipotese, ocupado, agir, integrado }: { m: MesConciliacao; hipotese: Hipotese; ocupado: boolean; agir: Agir; integrado: boolean }) {
  const [itens, setItens] = useState(false)
  const nome = mesExtenso(m.ano, m.mes)
  const aporte = m.aporte ?? 0, dif = m.diferenca ?? 0
  const hp = hipotese(m.ano, m.mes, aporte), hf = hipotese(m.ano, m.mes, m.liquido)
  const p = maisProvavel(hp, hf)
  const semPatrimonio = m.aporte == null
  // a partir do primeiro mês integrado, quem manda é o lançamento: a correção é feita nele, não por diferença
  const podeCompletar = !semPatrimonio && !(integrado && m.itens.length > 0)
  return (
    <section className="painel space-y-4">
      <div>
        <h2 className="titulo">{nome}: {semPatrimonio ? 'falta no Patrimônio' : m.itens.length ? 'os valores não batem' : 'falta no Finanças'}</h2>
        <p className="text-sm text-ink-2 mt-1">
          Aportes menos resgates: {m.itens.length ? <><Valor v={m.liquido} sinal /> no Finanças</> : 'nada no Finanças'}, {semPatrimonio ? 'nada no Patrimônio' : <><Valor v={m.aporte} sinal /> no Patrimônio</>}.
          {' '}<button className="btn-link" aria-expanded={itens} onClick={() => setItens(!itens)}>{itens ? 'Esconder os itens' : 'Ver os itens'}</button>
        </p>
      </div>
      {itens && <Itens m={m} ocupado={ocupado} agir={agir} />}
      <div className="grid sm:grid-cols-2 gap-3">
        {!semPatrimonio && (
          <Opcao titulo="Se vale o Patrimônio" h={hp} provavel={p === 1}>
            {podeCompletar
              ? <button className={p === 2 ? 'btn-ghost' : 'btn-primary'} disabled={ocupado} onClick={() => agir(() => api.valerPatrimonio(m.ano, m.mes), 'Lançado no Finanças.')}>Lançar {dif > 0 ? 'aporte' : 'resgate'} de {fmtBRL(Math.abs(dif))} no Finanças</button>
              : <p className="text-sm text-ink-2">Corrija o lançamento no Finanças, ou registre lá a movimentação que falta em “Ver os itens”.</p>}
            {podeCompletar && <p className="text-xs text-muted">O saldo de {nome.toLowerCase()} no Finanças muda junto.</p>}
          </Opcao>
        )}
        <Opcao titulo={m.itens.length ? 'Se vale o Finanças' : 'Se não houve aporte nem resgate'} h={hf} provavel={p === 2}>
          <button className={p === 2 || semPatrimonio ? 'btn-primary' : 'btn-ghost'} disabled={ocupado} onClick={() => agir(() => api.valerFinancas(m.ano, m.mes), `${nome} passou a usar os valores do Finanças.`)}>Usar {reais(m.liquido)} no Patrimônio</button>
        </Opcao>
      </div>
      {!semPatrimonio && <button className="btn-link text-sm" disabled={ocupado} onClick={() => agir(() => api.aceitar([{ chave: `conc:${chaveMes(m.ano, m.mes)}`, valorA: m.liquido, valorB: m.aporte }]), 'Diferença aceita.')}>Deixar como está e não perguntar de novo</button>}
    </section>
  )
}

function Itens({ m, ocupado, agir }: { m: MesConciliacao; ocupado: boolean; agir: Agir }) {
  const { conciliacao } = useStore()
  const candidato = (id: string) => conciliacao?.semLancamento.find((x) => x.id === id)?.candidato ?? null
  return (
    <div className="grid md:grid-cols-2 gap-6 text-sm">
      <div>
        <h3 className="font-medium mb-1">No Finanças</h3>
        {!m.itens.length ? <p className="text-muted">Nenhum aporte ou resgate.</p> : <ul>{m.itens.map((i) => (
          <li key={i.id} className="flex gap-3 py-1"><span className="text-muted tnum">{fmtData(i.data).slice(0, 5)}</span><Link className="flex-1 underline decoration-dotted" to={`/financas/lancamentos?id=${encodeURIComponent(i.id)}`}>{i.descricao}</Link><Valor v={i.tipo === 'investimento' ? i.valor : -i.valor} sinal /></li>))}</ul>}
      </div>
      <div>
        <h3 className="font-medium mb-1">No Patrimônio</h3>
        {!m.movimentacoes.length ? <p className="text-muted">{m.aporte == null ? 'Nada registrado.' : 'Só o total do mês, sem movimentações.'}</p> : <ul>{m.movimentacoes.map((x) => { const c = x.financasId ? null : candidato(x.id); return (
          <li key={x.id} className="py-1">
            <div className="flex gap-3"><span className="text-muted tnum">{fmtData(x.data).slice(0, 5)}</span><span className="flex-1">{TIPO_MOV_LABEL[x.tipo]} · {x.investimento ?? 'sem ativo'}</span><Valor v={x.entrada ? x.valor : -x.valor} sinal /></div>
            {!x.financasId && (c
              ? <button className="btn-link" disabled={ocupado} onClick={() => agir(() => api.vincularFinancas(x.id, c.id), 'Ligada ao lançamento que já existia.')}>É o mesmo que “{c.descricao}”</button>
              : <button className="btn-link" disabled={ocupado} onClick={() => agir(() => api.financasLancamento(x.id), 'Lançado no Finanças.')}>Registrar no Finanças</button>)}
          </li>) })}</ul>}
      </div>
    </div>
  )
}

function TabelaMeses({ meses, acao }: { meses: MesConciliacao[]; acao?: (m: MesConciliacao) => ReactNode }) {
  return (
    <table className="data"><thead><tr><th>Mês</th><th className="text-right">Finanças</th><th className="text-right">Patrimônio</th><th className="text-right">Diferença</th>{acao && <th />}</tr></thead>
      <tbody>{meses.map((m) => <tr key={chaveMes(m.ano, m.mes)}><td>{fmtMesAno(m.ano, m.mes)}</td><td className="text-right"><Valor v={m.liquido} sinal /></td><td className="text-right"><Valor v={m.aporte} sinal /></td><td className="text-right"><Valor v={m.diferenca} sinal /></td>{acao && <td className="text-right">{acao(m)}</td>}</tr>)}</tbody></table>
  )
}

function Dobra({ titulo, acao, children }: { titulo: string; acao?: ReactNode; children: ReactNode }) {
  const [aberta, setAberta] = useState(false)
  return (
    <div className="linha !block">
      <div className="flex items-center gap-4"><button className="flex-1 text-left py-1" aria-expanded={aberta} onClick={() => setAberta(!aberta)}><span aria-hidden className="inline-block w-4 text-muted">{aberta ? '▾' : '▸'}</span>{titulo}</button>{acao}</div>
      {aberta && <div className="pt-3 pb-1 pl-4">{children}</div>}
    </div>
  )
}

/** Todos os meses de uma vez: a cor diz onde olhar. */
function Calendario({ inicio, meses, pendentes }: { inicio: string; meses: MesConciliacao[]; pendentes: Set<string> }) {
  const porMes = new Map(meses.map((m) => [chaveMes(m.ano, m.mes), m]))
  const hoje = hojeISO().slice(0, 7)
  const anos = Array.from({ length: Number(hoje.slice(0, 4)) - Number(inicio.slice(0, 4)) + 1 }, (_, i) => Number(hoje.slice(0, 4)) - i)
  const estado = (k: string) => {
    if (k < inicio || k > hoje) return null
    if (pendentes.has(k)) return { cls: 'mes-conferir', dica: 'a conferir' }
    const s = porMes.get(k)?.situacao
    if (s === 'confere') return { cls: 'mes-ok', dica: 'confere' }
    if (s === 'aceito') return { cls: 'mes-ok', dica: 'diferença aceita' }
    return { cls: 'mes-vazio', dica: s === 'sem_controle' ? 'o Finanças não acompanhava investimentos' : 'sem aportes nem resgates' }
  }
  if (!meses.length) return <Vazio>Nenhum aporte ou resgate registrado ainda.</Vazio>
  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h2 className="titulo">Todos os meses</h2>
        <ul className="flex flex-wrap gap-4 text-sm text-ink-2"><li><i className="mes-chave mes-ok" /> confere</li><li><i className="mes-chave mes-conferir" /> a conferir</li><li><i className="mes-chave mes-vazio" /> nada a comparar</li></ul>
      </div>
      <div className="space-y-1">{anos.map((a) => (
        <div key={a} className="grid gap-1 items-center" style={{ gridTemplateColumns: '3.25rem repeat(12, minmax(0, 1fr))' }}>
          <span className="text-sm text-ink-2 tnum">{a}</span>
          {MESES_CURTO.map((n, i) => { const e = estado(chaveMes(a, i + 1)); return e
            ? <Link key={n} to={`/patrimonio/anos?ano=${a}&mes=${i + 1}`} title={`${n}/${a}: ${e.dica}`} aria-label={`${n} de ${a}: ${e.dica}`} className={`mes ${e.cls}`}>{n.toLowerCase()}</Link>
            : <span key={n} className="mes text-muted opacity-50">{n.toLowerCase()}</span> })}
        </div>))}</div>
    </section>
  )
}

function NovoValor({ item, onFechar, onSalvar }: { item: ValorAntigo; onFechar: () => void; onSalvar: (fn: () => Promise<unknown>) => void }) {
  const { base } = useStore()
  const bem = item.tipo === 'bem' ? base.bens.find((b) => b.id === item.id) : null
  const [valor, setValor] = useState('')
  const [data, setData] = useState(hojeISO())
  const [fonte, setFonte] = useState(bem?.categoria === 'veiculo' ? 'FIPE' : '')
  const v = parseValorBR(valor)
  const salvar = () => {
    if (v == null || v < 0) return
    onSalvar(() => item.tipo === 'bem' ? api.criar('avaliacoesBem', { bemId: item.id, data, valor: v, fonte: fonte.trim() || 'informado por mim', observacoes: null })
      : item.tipo === 'conta' ? api.criar('saldosConta', { contaId: item.id, ano: Number(data.slice(0, 4)), mes: Number(data.slice(5, 7)), data, saldo: v, situacao: 'confirmada', origem: 'manual', observacoes: null })
      : api.criar('saldosDivida', { dividaId: item.id, data, saldoDevedor: v, origem: 'manual', observacoes: null }))
  }
  return (
    <Modal aberto titulo={item.nome} onFechar={onFechar} largura="max-w-md">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); salvar() }}>
        <p className="text-sm text-ink-2">Hoje o Patrimônio usa <Valor v={item.valor} />. O valor novo vale a partir da data informada; os meses anteriores não mudam.{bem && bem.percentualPropriedade < 1 && ' Informe o valor do bem inteiro: a sua parte é calculada.'}</p>
        <Campo rotulo={item.tipo === 'divida' ? 'Saldo devedor (R$)' : item.tipo === 'conta' ? 'Saldo (R$)' : 'Valor (R$)'}><input className="input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} autoFocus required /></Campo>
        <Campo rotulo="Data"><input className="input" type="date" value={data} max={hojeISO()} onChange={(e) => setData(e.target.value)} required /></Campo>
        {item.tipo === 'bem' && <Campo rotulo="Fonte"><input className="input" value={fonte} onChange={(e) => setFonte(e.target.value)} placeholder="Ex.: FIPE, corretor, anúncio" /></Campo>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onFechar}>Cancelar</button><button className="btn-primary" disabled={v == null || v < 0}>Salvar</button></div>
      </form>
    </Modal>
  )
}
