import { Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { ItemCategoria, ResumoMes } from '@fin/lib/analytics'
import { mediaComGasto, type PontoTendencia } from '@fin/lib/tendencia'
import { fmtBRL, fmtCompact, fmtPct, nomeMesCurto } from '@fin/lib/format'
import { CORES, Legenda, Tip, eixo, grade, tickBRL } from './common'

/** Barras horizontais de categorias (top N + Outros), uma cor só: o nome já identifica. */
export function CategoriasBarras({ itens, total, max = 8, onClick }: { itens: ItemCategoria[]; total: number; max?: number; onClick?: (nome: string) => void }) {
  // categorias cujo saldo do período ficou negativo (só estornos) não viram barras
  const positivos = itens.filter((i) => i.valor > 0)
  const top = positivos.slice(0, max)
  const resto = positivos.slice(max)
  const dados = [...top, ...(resto.length ? [{ nome: `Demais (${resto.length})`, valor: resto.reduce((s, i) => s + i.valor, 0), grupo: null, n: resto.length }] : [])]
  if (!dados.length) return <div className="text-sm text-muted py-6 text-center">Sem despesas no período.</div>
  const h = Math.max(160, dados.length * 30 + 20)
  return (
    <div style={{ height: h }}>
      <ResponsiveContainer>
        <BarChart data={dados} layout="vertical" margin={{ left: 8, right: 64, top: 4, bottom: 4 }} barCategoryGap={6}>
          <CartesianGrid {...grade} horizontal={false} vertical />
          <XAxis type="number" tickFormatter={tickBRL} {...eixo} />
          <YAxis type="category" dataKey="nome" width={150} {...eixo} tick={{ fill: 'var(--ink-2)', fontSize: 12 }} />
          <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<Tip extra={(r) => `${fmtPct(total ? Number(r.valor) / total : 0)} do total · ${r.n} lançamento(s)`} />} />
          <Bar dataKey="valor" name="Gastos" fill={CORES.gastos} radius={[0, 4, 4, 0]} maxBarSize={18} onClick={(d) => { const nome = (d as { payload?: { nome?: string } }).payload?.nome ?? (d as { nome?: string }).nome; if (onClick && nome && !nome.startsWith('Demais')) onClick(nome) }} cursor={onClick ? 'pointer' : undefined}
            label={{ position: 'right', fill: 'var(--ink-2)', fontSize: 11, formatter: (v: unknown) => fmtCompact(Number(v)) }} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Gasto acumulado: este mês, o anterior e a previsão até o fim. */
export function AcumuladoComparadoChart({ pontos, nome, nomeAnterior }: { pontos: { dia: number; atual: number | null; anterior: number | null; previsao: number | null }[]; nome: string; nomeAnterior: string }) {
  const temPrevisao = pontos.some((p) => p.previsao != null), temAnterior = pontos.some((p) => p.anterior != null)
  return (
    <div>
      <div style={{ height: 230 }}>
        <ResponsiveContainer>
          <LineChart data={pontos} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
            <CartesianGrid {...grade} />
            <XAxis dataKey="dia" {...eixo} ticks={[1, 5, 10, 15, 20, 25, 30]} />
            <YAxis tickFormatter={tickBRL} {...eixo} width={74} />
            <Tooltip content={<Tip titulo={(l) => `Até o dia ${l}`} />} />
            {temAnterior && <Line dataKey="anterior" name={nomeAnterior} stroke="var(--muted)" strokeWidth={2} dot={false} type="stepAfter" isAnimationActive={false} />}
            {temPrevisao && <Line dataKey="previsao" name="Previsão" stroke={CORES.gastos} strokeWidth={2} strokeDasharray="5 5" dot={false} type="linear" isAnimationActive={false} />}
            <Line dataKey="atual" name={nome} stroke={CORES.gastos} strokeWidth={3} dot={false} activeDot={{ r: 4 }} type="stepAfter" isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <Legenda itens={[{ nome, cor: CORES.gastos }, ...(temAnterior ? [{ nome: nomeAnterior, cor: 'var(--muted)' }] : []), ...(temPrevisao ? [{ nome: 'Tracejado: previsão', cor: 'color-mix(in oklab, var(--gastos) 45%, transparent)' }] : [])]} />
    </div>
  )
}

/** Visão anual: renda, gastos, investimentos por mês + saldo (linha). */
export function MesesChart({ meses, onClickMes }: { meses: ResumoMes[]; onClickMes?: (mes: number) => void }) {
  const dados = meses.map((m) => ({ mes: nomeMesCurto(m.mes), n: m.mes, Renda: m.temDados ? m.renda : null, Gastos: m.temDados ? m.gastos : null, Investimentos: m.temDados ? m.aportes : null, Saldo: m.temDados ? m.saldo : null }))
  return (
    <div>
      <div style={{ height: 280 }}>
        <ResponsiveContainer>
          <ComposedChart data={dados} margin={{ left: 4, right: 8, top: 8, bottom: 0 }} barGap={2} barCategoryGap="20%" onClick={(s) => { const idx = (s as { activeIndex?: number | string | null })?.activeIndex; const p = idx != null ? dados[Number(idx)] : undefined; if (p?.n && onClickMes) onClickMes(p.n) }}>
            <CartesianGrid {...grade} />
            <XAxis dataKey="mes" {...eixo} />
            <YAxis tickFormatter={tickBRL} {...eixo} width={78} />
            <ReferenceLine y={0} stroke="var(--axis)" />
            <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<Tip />} />
            <Bar dataKey="Renda" fill={CORES.renda} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar dataKey="Gastos" fill={CORES.gastos} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar dataKey="Investimentos" fill={CORES.invest} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Line dataKey="Saldo" stroke={CORES.saldo} strokeWidth={2} dot={{ r: 3, fill: 'var(--surface)', strokeWidth: 2 }} activeDot={{ r: 5 }} type="monotone" connectNulls={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <Legenda itens={[{ nome: 'Renda líquida', cor: CORES.renda }, { nome: 'Gastos', cor: CORES.gastos }, { nome: 'Investimentos', cor: CORES.invest }, { nome: 'Saldo do mês', cor: CORES.saldo }]} />
    </div>
  )
}

/** Acumulado no ano. */
export function AcumuladoChart({ meses }: { meses: ResumoMes[] }) {
  let r = 0, g = 0, s = 0
  const dados = meses.filter((m) => m.temDados).map((m) => { r += m.renda; g += m.gastos; s += m.saldo; return { mes: nomeMesCurto(m.mes), 'Renda acumulada': Math.round(r), 'Gastos acumulados': Math.round(g), 'Saldo acumulado': Math.round(s) } })
  return (
    <div>
      <div style={{ height: 240 }}>
        <ResponsiveContainer>
          <LineChart data={dados} margin={{ left: 4, right: 8, top: 8, bottom: 0 }}>
            <CartesianGrid {...grade} />
            <XAxis dataKey="mes" {...eixo} />
            <YAxis tickFormatter={tickBRL} {...eixo} width={78} />
            <ReferenceLine y={0} stroke="var(--axis)" />
            <Tooltip content={<Tip />} />
            <Line dataKey="Renda acumulada" stroke={CORES.renda} strokeWidth={2} dot={false} activeDot={{ r: 4 }} type="monotone" />
            <Line dataKey="Gastos acumulados" stroke={CORES.gastos} strokeWidth={2} dot={false} activeDot={{ r: 4 }} type="monotone" />
            <Line dataKey="Saldo acumulado" stroke={CORES.saldo} strokeWidth={2} dot={false} activeDot={{ r: 4 }} type="monotone" />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <Legenda itens={[{ nome: 'Renda acumulada', cor: CORES.renda }, { nome: 'Gastos acumulados', cor: CORES.gastos }, { nome: 'Saldo acumulado', cor: CORES.saldo }]} />
    </div>
  )
}

/** Comparação entre anos (totais ou médias mensais). */
export function AnosChart({ dados }: { dados: { ano: number; Renda: number; Gastos: number; Investimentos: number }[] }) {
  return (
    <div>
      <div style={{ height: 220 }}>
        <ResponsiveContainer>
          <BarChart data={dados} margin={{ left: 4, right: 8, top: 8, bottom: 0 }} barGap={2} barCategoryGap="25%">
            <CartesianGrid {...grade} />
            <XAxis dataKey="ano" {...eixo} />
            <YAxis tickFormatter={tickBRL} {...eixo} width={78} />
            <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<Tip />} />
            <Bar dataKey="Renda" fill={CORES.renda} radius={[4, 4, 0, 0]} maxBarSize={36} />
            <Bar dataKey="Gastos" fill={CORES.gastos} radius={[4, 4, 0, 0]} maxBarSize={36} />
            <Bar dataKey="Investimentos" fill={CORES.invest} radius={[4, 4, 0, 0]} maxBarSize={36} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <Legenda itens={[{ nome: 'Renda líquida', cor: CORES.renda }, { nome: 'Gastos', cor: CORES.gastos }, { nome: 'Investimentos', cor: CORES.invest }]} />
    </div>
  )
}

/** Tendência de uma categoria: valor mensal, média móvel de 3 meses e média do período. */
export function TendenciaChart({ pontos, onClickMes }: { pontos: PontoTendencia[]; onClickMes?: (ano: number, mes: number) => void }) {
  const { media } = mediaComGasto(pontos)
  const dados = pontos.map((p) => ({ mes: `${nomeMesCurto(p.mes)}/${String(p.ano).slice(2)}`, ano: p.ano, n: p.mes, 'No mês': p.valor, 'Média móvel (3 meses)': p.media3 }))
  return (
    <div>
      <div style={{ height: 280 }}>
        <ResponsiveContainer>
          <ComposedChart data={dados} margin={{ left: 4, right: 8, top: 8, bottom: 0 }} barCategoryGap="18%" onClick={(s) => { const idx = (s as { activeIndex?: number | string | null })?.activeIndex; const p = idx != null ? dados[Number(idx)] : undefined; if (p && onClickMes) onClickMes(p.ano, p.n) }}>
            <CartesianGrid {...grade} />
            <XAxis dataKey="mes" {...eixo} interval="preserveStartEnd" minTickGap={12} />
            <YAxis tickFormatter={tickBRL} {...eixo} width={78} />
            <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<Tip />} />
            <ReferenceLine y={media} stroke="var(--muted)" strokeDasharray="4 4" />
            <Bar dataKey="No mês" fill={CORES.gastos} radius={[3, 3, 0, 0]} maxBarSize={22} />
            <Line dataKey="Média móvel (3 meses)" stroke={CORES.saldo} strokeWidth={2} dot={false} type="monotone" connectNulls={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <Legenda itens={[{ nome: 'Gasto no mês', cor: CORES.gastos }, { nome: 'Média móvel de 3 meses', cor: CORES.saldo }, { nome: `Média dos meses com gasto (${fmtBRL(media)})`, cor: 'var(--muted)' }]} />
    </div>
  )
}
