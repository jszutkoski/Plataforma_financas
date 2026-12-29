import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { aplicarRestauracao, configurar, copiar, copiarSePreciso, descartar, estado, pedirRestauracao } from './copias.ts'

/** perfil com os dois bancos em WAL e uma conexão aberta, como no app em uso */
function perfil() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "cópias d'água-")), dados = path.join(userData, 'dados')
  fs.mkdirSync(dados)
  const abrir = (a: string, t: string) => { const db = new DatabaseSync(path.join(dados, a)); db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS ${t} (v INTEGER)`); return db }
  const fin = abrir('financas.db', 'lancamentos'), pat = abrir('patrimonio.db', 'investimentos')
  fin.exec('INSERT INTO lancamentos VALUES (1)')
  return { c: { userData, dados }, fin, pat, fim: () => { for (const d of [fin, pat]) try { d.close() } catch { /* já fechado */ } fs.rmSync(userData, { recursive: true }) } }
}
const valores = (arq: string) => { const d = new DatabaseSync(arq); try { return d.prepare('SELECT v FROM lancamentos').all().map((r) => (r as { v: number }).v) } finally { d.close() } }

test('copia na primeira vez e depois só quando passa uma semana, com o banco aberto', () => {
  const p = perfil()
  assert.equal(copiarSePreciso(p.c, '2026-12-01'), true)
  p.fin.exec('INSERT INTO lancamentos VALUES (2)')
  assert.equal(copiarSePreciso(p.c, '2026-12-07'), false)
  assert.equal(copiarSePreciso(p.c, '2026-12-08'), true)
  const e = estado(p.c, '2026-12-08')
  assert.deepEqual(e.copias.map((x) => x.nome), ['2026-12-08', '2026-12-01'])
  assert.deepEqual(valores(path.join(e.pasta, '2026-12-01', 'financas.db')), [1])
  assert.deepEqual(valores(path.join(e.pasta, '2026-12-08', 'financas.db')), [1, 2])
  assert.deepEqual([e.atrasada, estado(p.c, '2026-12-22').atrasada], [false, true])
  p.fim()
})

test('desligada não copia; uma cópia com data futura não suspende as seguintes', () => {
  const p = perfil()
  copiar(p.c, '2030-01-01')
  assert.equal(copiarSePreciso(p.c, '2026-12-01'), true)
  configurar(p.c, { ativo: false })
  assert.equal(copiarSePreciso(p.c, '2027-12-01'), false)
  p.fim()
})

test('pasta escolhida: cria a subpasta; se a pasta some, avisa e não cria outra', () => {
  const p = perfil(), fora = path.join(p.c.userData, 'nuvem'); fs.mkdirSync(fora)
  const e = configurar(p.c, { pasta: fora })
  assert.ok(e.pasta.startsWith(fora) && e.copias.length === 1)
  fs.renameSync(fora, `${fora}2`)
  assert.equal(copiarSePreciso(p.c, '2099-01-01'), false)
  assert.equal(fs.existsSync(fora), false)
  assert.match(estado(p.c).erro!, /não foi encontrada/)
  assert.equal(estado(p.c).atrasada, true)
  fs.renameSync(`${fora}2`, fora)
  assert.equal(copiar(p.c).erro, null)
  p.fim()
})

test('limpeza: 8 recentes e a primeira de cada mês anterior; o que o app não criou fica', () => {
  const dias = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 11, 28 - 7 * i)).toISOString().slice(0, 10))
  const sai = new Set(descartar(dias)), fica = dias.filter((d) => !sai.has(d))
  assert.deepEqual(fica.slice(0, 8), dias.slice(0, 8))
  assert.equal(fica.length, 20)
  assert.deepEqual(fica.slice(8, 10), ['2026-11-02', '2026-10-05'])
  assert.deepEqual(descartar(fica), [], 'rodar de novo não apaga mais nada')
  const p = perfil()
  for (const d of dias.slice(0, 12).reverse()) copiar(p.c, d)
  const dir = estado(p.c).pasta
  fs.writeFileSync(path.join(dir, 'anotação.txt'), 'x')
  copiar(p.c, '2027-01-04')
  assert.ok(fs.existsSync(path.join(dir, 'anotação.txt')))
  p.fim()
})

test('restaurar troca os dois bancos na partida seguinte e guarda o que havia', () => {
  const p = perfil()
  copiar(p.c, '2026-12-01')
  p.fin.exec('INSERT INTO lancamentos VALUES (2)')
  const { guardado } = pedirRestauracao(p.c, '2026-12-01')
  p.fin.exec('INSERT INTO lancamentos VALUES (3)') // fica no WAL do banco atual e não pode vazar para o restaurado
  const copiaWal = fs.readFileSync(path.join(p.c.dados, 'financas.db-wal'))
  p.fin.close(); p.pat.close()
  fs.writeFileSync(path.join(p.c.dados, 'financas.db-wal'), copiaWal)
  assert.equal(aplicarRestauracao(p.c), true)
  assert.deepEqual(valores(path.join(p.c.dados, 'financas.db')), [1])
  assert.deepEqual(valores(path.join(guardado, 'financas.db')), [1, 2])
  assert.equal(aplicarRestauracao(p.c), false)
  p.fim()
})

test('cópia danificada é recusada e os dados atuais ficam como estão', () => {
  const p = perfil()
  const dir = path.join(copiar(p.c, '2026-12-01').pasta, '2026-12-01')
  fs.writeFileSync(path.join(dir, 'patrimonio.db'), 'isto não é um banco')
  assert.throws(() => pedirRestauracao(p.c, '2026-12-01'))
  assert.throws(() => pedirRestauracao(p.c, '../dados'), /não encontrada/)
  assert.equal(aplicarRestauracao(p.c), false)
  assert.deepEqual(p.fin.prepare('SELECT v FROM lancamentos').all().length, 1)
  p.fim()
})
