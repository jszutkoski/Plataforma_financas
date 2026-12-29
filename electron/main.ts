/**
 * Processo principal: abre a janela, guarda os bancos na pasta de dados do usuário e
 * atende a interface por IPC. Não há servidor HTTP nem porta aberta.
 */
import { app, BrowserWindow, Menu, dialog, ipcMain, screen, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import * as atualizacao from './atualizacao.ts'
import * as copias from './copias.ts'

const DEV_URL = process.env.VITE_DEV_SERVER_URL
const RAIZ = path.join(__dirname, '..')

/** Pasta de dados do usuário (%APPDATA% no Windows, ~/.config no Linux). */
const pastaDados = (): string => {
  const dir = path.join(app.getPath('userData'), 'dados')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const caminhos = () => ({ userData: app.getPath('userData'), dados: pastaDados() })

/**
 * Primeira execução: traz os bancos dos apps antigos (~/financas, ~/patrimonio), se existirem.
 * `VACUUM INTO` copia de forma consistente mesmo com WAL pendente, e não altera a origem.
 */
function migrarBancosAntigos(dir: string) {
  const origens: [string, string][] = [
    [process.env.FINANCAS_DB_ANTIGO ?? path.join(os.homedir(), 'financas', 'data', 'financas.db'), path.join(dir, 'financas.db')],
    [process.env.PATRIMONIO_DB_ANTIGO ?? path.join(os.homedir(), 'patrimonio', 'data', 'patrimonio.db'), path.join(dir, 'patrimonio.db')],
  ]
  for (const [origem, destino] of origens) {
    if (fs.existsSync(destino) || !fs.existsSync(origem)) continue
    try {
      const src = new DatabaseSync(origem, { readOnly: true })
      try { src.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`) } finally { src.close() }
      console.log(`[migração] ${origem} → ${destino}`)
    } catch (e) {
      console.error(`[migração] falhou para ${origem}:`, e)
    }
  }
}

async function registrarCanais() {
  // importados só depois que os caminhos dos bancos estão definidos (os módulos abrem o SQLite ao carregar)
  const financas = await import('../core/financas/api.ts')
  const patrimonio = await import('../core/patrimonio/api.ts')
  const integracao = await import('../core/integracao.ts')
  financas.iniciar()
  integracao.iniciar()

  const modulos: Record<string, Record<string, unknown>> = { fin: financas, pat: patrimonio }

  ipcMain.handle('app:chamar', async (_e, canal: string, carga: unknown) => {
    const [ns, operacao] = String(canal).split(':')
    const fn = modulos[ns]?.[operacao]
    if (typeof fn !== 'function') return { ok: false, erro: `Operação desconhecida: ${canal}` }
    try {
      const dados = await (fn as (c: unknown) => unknown)(carga)
      return { ok: true, dados }
    } catch (e) {
      const err = e as Error & { corpo?: unknown }
      console.error(`[${canal}]`, err)
      return { ok: false, erro: err.message ?? String(e), corpo: err.corpo ?? null }
    }
  })

  // salvar arquivo (backup, CSV): diálogo nativo em vez de download do navegador
  ipcMain.handle('app:salvar-arquivo', async (e, nomeSugerido: string, conteudo: string) => {
    const janela = BrowserWindow.fromWebContents(e.sender)!
    const { canceled, filePath } = await dialog.showSaveDialog(janela, { defaultPath: path.join(app.getPath('downloads'), nomeSugerido) })
    if (canceled || !filePath) return { ok: false, cancelado: true }
    fs.writeFileSync(filePath, conteudo, 'utf8')
    return { ok: true, arquivo: filePath }
  })

  ipcMain.handle('app:abrir-pasta', (_e, alvo: string) => shell.showItemInFolder(alvo))
  // atualização: só quando o usuário pede (nenhuma consulta automática ao abrir)
  const resultado = async <T>(fn: () => Promise<T> | T) => { try { return { ok: true, dados: await fn() } } catch (e) { return { ok: false, erro: (e as Error).message ?? String(e) } } }
  ipcMain.handle('app:atualizacao-verificar', () => resultado(() => atualizacao.verificar()))
  ipcMain.handle('app:atualizacao-instalar', (e) => resultado(() => atualizacao.instalar(e.sender)))
  ipcMain.handle('app:reiniciar', () => atualizacao.reiniciar())
  ipcMain.handle('app:copias-estado', () => resultado(() => copias.estado(caminhos())))
  ipcMain.handle('app:copias-copiar', () => resultado(() => copias.copiar(caminhos())))
  ipcMain.handle('app:copias-configurar', (_e, ativo: boolean) => resultado(() => copias.configurar(caminhos(), { ativo: !!ativo })))
  ipcMain.handle('app:copias-abrir', () => shell.openPath(copias.estado(caminhos()).pasta))
  ipcMain.handle('app:copias-pasta', (e) => resultado(async () => {
    // a pasta só muda pelo diálogo do sistema: a interface não envia caminhos
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, { title: 'Pasta das cópias de segurança', properties: ['openDirectory', 'createDirectory'] })
    return canceled || !filePaths[0] ? null : copias.configurar(caminhos(), { pasta: filePaths[0] })
  }))
  ipcMain.handle('app:copias-restaurar', (_e, nome: string) => resultado(() => { const r = copias.pedirRestauracao(caminhos(), String(nome)); setTimeout(() => atualizacao.reiniciar(), 300); return r }))
  ipcMain.handle('app:info', () => ({ versao: app.getVersion(), pastaDados: pastaDados(), electron: process.versions.electron, node: process.versions.node }))
}

// ---------- tamanho e posição da janela ----------
interface EstadoJanela { width: number; height: number; x?: number; y?: number; maximizada?: boolean }
const arquivoJanela = () => path.join(app.getPath('userData'), 'janela.json')

/** Último tamanho da janela. A posição só vale se ainda cair em algum monitor ligado (no Wayland quem posiciona é o sistema). */
function lerEstadoJanela(): EstadoJanela {
  const padrao: EstadoJanela = { width: 1280, height: 860 }
  try {
    const e = JSON.parse(fs.readFileSync(arquivoJanela(), 'utf8')) as EstadoJanela
    if (!(e.width >= 900 && e.height >= 600)) return padrao
    const visivel = e.x != null && e.y != null && screen.getAllDisplays().some(({ workArea: a }) => e.x! + 100 > a.x && e.x! < a.x + a.width - 100 && e.y! >= a.y && e.y! < a.y + a.height - 50)
    return visivel ? e : { width: e.width, height: e.height, maximizada: e.maximizada }
  } catch { return padrao }
}
function guardarEstadoJanela(j: BrowserWindow) {
  try { fs.writeFileSync(arquivoJanela(), JSON.stringify({ ...j.getNormalBounds(), maximizada: j.isMaximized() })) } catch (e) { console.error('[janela]', e) }
}

/**
 * Traz a janela para a frente quando o app é aberto de novo. No Wayland o sistema pode ignorar focus() e o app
 * não fica sabendo que está minimizado; esconder e mostrar cria a superfície outra vez, e a janela reaparece.
 */
function mostrarJanela() {
  const [j] = BrowserWindow.getAllWindows()
  if (!j) { criarJanela(); return }
  if (j.isMinimized()) j.restore()
  if (process.platform === 'linux' && !j.isFocused()) j.hide()
  j.show()
  j.focus()
}

function criarJanela() {
  const estado = lerEstadoJanela()
  const janela = new BrowserWindow({
    width: estado.width, height: estado.height, x: estado.x, y: estado.y, minWidth: 900, minHeight: 600,
    title: 'Finanças',
    icon: path.join(RAIZ, 'recursos', 'icone.png'),
    backgroundColor: '#111417',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  if (estado.maximizada) janela.maximize()
  janela.on('close', () => guardarEstadoJanela(janela))
  janela.on('page-title-updated', (e) => e.preventDefault())
  if (DEV_URL) janela.loadURL(DEV_URL)
  else janela.loadFile(path.join(RAIZ, 'dist', 'index.html'))
  // links externos abrem no navegador do sistema, nunca dentro do app
  janela.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' } })
  return janela
}

// uma instância só: dois processos gravando no mesmo banco causariam conflito
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let pronto = false
  // antes de os bancos abrirem não há o que mostrar: a janela aparece sozinha no fim da partida
  app.on('second-instance', () => { if (pronto) mostrarJanela() })

  app.whenReady().then(async () => {
    const dir = pastaDados()
    copias.aplicarRestauracao(caminhos())
    migrarBancosAntigos(dir)
    process.env.FINANCAS_DB ??= path.join(dir, 'financas.db')
    process.env.PATRIMONIO_DB ??= path.join(dir, 'patrimonio.db')
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Arquivo', submenu: [{ role: 'quit', label: 'Sair' }] },
      { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, { type: 'separator' }, { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] },
      { label: 'Exibir', submenu: [{ role: 'reload', label: 'Recarregar' }, { role: 'resetZoom', label: 'Zoom normal' }, { role: 'zoomIn', label: 'Ampliar' }, { role: 'zoomOut', label: 'Reduzir' }, { type: 'separator' }, { role: 'toggleDevTools', label: 'Ferramentas de desenvolvedor' }] },
    ]))
    await registrarCanais()
    criarJanela()
    pronto = true
    // cópia semanal: depois de a janela aparecer, e de hora em hora para quem deixa o app aberto
    setTimeout(() => copias.copiarSePreciso(caminhos()), 5_000)
    setInterval(() => copias.copiarSePreciso(caminhos()), 3_600_000)
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) criarJanela() })
  }).catch((e) => {
    // sem isto o processo ficava vivo, sem janela, e os cliques seguintes no atalho não faziam nada
    console.error('[partida]', e)
    const dados = path.join(app.getPath('userData'), 'dados')
    const r = dialog.showMessageBoxSync({
      type: 'error', title: 'Finanças', message: 'O Finanças não conseguiu abrir os seus dados.',
      detail: `${(e as Error).message ?? String(e)}\n\nNada foi alterado. As cópias de segurança ficam em:\n${path.join(dados, 'backups')}`,
      buttons: ['Abrir a pasta dos dados', 'Fechar'], defaultId: 0, cancelId: 1,
    })
    if (r === 0) void shell.openPath(dados).finally(() => app.exit(1))
    else app.exit(1)
  })

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
