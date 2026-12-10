// Estensione VS Code: apre la webview del monitor e le passa i dati letti da ~/.claude.
import * as fs from 'node:fs'
import * as vscode from 'vscode'

import { readAgentDetail, readSnapshot } from './core/reader'

let panel: vscode.WebviewPanel | undefined

export function activate(context: vscode.ExtensionContext) {
  // pulsante fisso nella barra di stato: un clic apre il monitor
  const button = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100)
  button.text = '$(organization) Brigata'
  button.tooltip = 'Apri il monitor dei workflow (brigata)'
  button.command = 'brigataMonitor.open'
  button.show()
  context.subscriptions.push(button)

  context.subscriptions.push(
    vscode.commands.registerCommand('brigataMonitor.open', () => {
      if (panel) {
        panel.reveal(vscode.ViewColumn.Beside)
        return
      }
      const dist = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview')
      panel = vscode.window.createWebviewPanel('brigataMonitor', 'Brigata Monitor', vscode.ViewColumn.Beside, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [dist],
      })
      panel.webview.html = html(panel.webview, dist)
      panel.webview.onDidReceiveMessage(msg => {
        const m = msg as { type: string; reqId: number; run?: string; agent?: string }
        let data: unknown = null
        try {
          data = m.type === 'snapshot' ? readSnapshot() : m.type === 'agent' ? readAgentDetail(m.run ?? '', m.agent ?? '') : null
        } catch (e) {
          data = null
          console.error('brigata-monitor', e)
        }
        void panel?.webview.postMessage({ reqId: m.reqId, data })
      })
      panel.onDidDispose(() => (panel = undefined))
    }),
  )
}

export function deactivate() {}

function html(webview: vscode.Webview, dist: vscode.Uri): string {
  const js = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'assets', 'index.js'))
  const cssPath = vscode.Uri.joinPath(dist, 'assets', 'index.css')
  const css = fs.existsSync(cssPath.fsPath) ? webview.asWebviewUri(cssPath) : null
  const nonce = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join('')
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource};" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${css ? `<link rel="stylesheet" href="${css}" />` : ''}
<title>Brigata Monitor</title>
</head>
<body>
<div id="root"></div>
<script type="module" nonce="${nonce}" src="${js}"></script>
</body>
</html>`
}
