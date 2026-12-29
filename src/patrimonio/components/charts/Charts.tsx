import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtBRL, nomeMesCurto } from '@pat/lib/format'
import { useStore } from '@pat/lib/store'
import { CORES, Legenda, Tip, eixo, grade, tickBRL } from './common'
import type { ResumoMes } from '@pat-shared/calc'

const rotuloMes = (chave: string) => { const [a, m] = chave.split('-'); return `${nomeMesCurto(Number(m))}/${a.slice(2)}` }

export interface PontoAplicado { chave: string; saldo: number; aplicado: number; faixa: [number, number] }

/** Saldo e dinheiro aplicado. A faixa entre as linhas é o que rendeu no período. */
export function SaldoAplicadoChart({ pontos }: { pontos: PontoAplicado[] }) {
  const { oculto } = useStore()
  return (
    <div>
      <div style={{ height: 260 }} className={oculto ? 'oculto' : ''}>
        <ResponsiveContainer>
          <ComposedChart data={pontos} margin={{ left: 4, right: 12, top: 8, bottom: 0 }}>
            <CartesianGrid {...grade} />
            <XAxis dataKey="chave" tickFormatter={rotuloMes} {...eixo} interval="preserveStartEnd" minTickGap={28} />
            <YAxis tickFormatter={tickBRL} {...eixo} width={78} />
            <Tooltip content={({ active, payload }) => {
              const p = active ? (payload?.[0]?.payload as PontoAplicado | undefined) : undefined
              return p ? <div className="viz-tooltip tnum"><div className="font-medium mb-1">{rotuloMes(p.chave)}</div><div>Saldo {fmtBRL(p.saldo)}</div><div>Aplicado {fmtBRL(p.aplicado)}</div><div className="text-ink-2">Rendimento acumulado {fmtBRL(p.saldo - p.aplicado)}</div></div> : null
            }} />
            <Area dataKey="faixa" fill={CORES.invest} fillOpacity={0.22} stroke="none" activeDot={false} type="linear" isAnimationActive={false} />
            <Line dataKey="aplicado" stroke="var(--muted)" strokeWidth={2} dot={false} type="linear" isAnimationActive={false} />
            <Line dataKey="saldo" stroke={CORES.invest} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} type="linear" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <Legenda itens={[{ nome: 'Saldo', cor: CORES.invest }, { nome: 'Dinheiro aplicado', cor: 'var(--muted)' }, { nome: 'Entre as linhas: rendimento', cor: 'color-mix(in oklab, var(--invest) 30%, transparent)' }]} />
    </div>
  )
}

/** Resultado apurado e aporte líquido de cada mês do ano. */
export function ResultadoMensalChart({ meses }: { meses: ResumoMes[] }) {
  const { oculto } = useStore()
  const dados = meses.map((m) => ({ nome: nomeMesCurto(m.mes), Resultado: m.resultado, 'Aporte líquido': m.aportesLiquidos, sit: m.situacao }))
  return (
    <div>
      <div style={{ height: 220 }} className={oculto ? 'oculto' : ''}>
        <ResponsiveContainer>
          <BarChart data={dados} margin={{ left: 4, right: 8, top: 8, bottom: 0 }} barGap={2} barCategoryGap="25%">
            <CartesianGrid {...grade} />
            <XAxis dataKey="nome" {...eixo} />
            <YAxis tickFormatter={tickBRL} {...eixo} width={78} />
            <ReferenceLine y={0} stroke="var(--axis)" />
            <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<Tip extra={(r) => (r.sit === 'completo' ? null : r.sit === 'parcial' ? 'dados parciais' : 'sem registros')} />} />
            <Bar dataKey="Resultado" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false}>
              {dados.map((d, i) => <Cell key={i} fill={(d.Resultado ?? 0) >= 0 ? CORES.invest : CORES.gastos} />)}
            </Bar>
            <Bar dataKey="Aporte líquido" fill={CORES.renda} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <Legenda itens={[{ nome: 'Resultado apurado (positivo)', cor: CORES.invest }, { nome: 'Resultado apurado (negativo)', cor: CORES.gastos }, { nome: 'Aporte líquido (dinheiro novo)', cor: CORES.renda }]} />
    </div>
  )
}
