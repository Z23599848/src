import { app, BrowserWindow, dialog } from 'electron';
import { startOperatorServer } from './server.js';

let runtime;
let mainWindow;
let quitting = false;

async function createWindow() {
  const address = runtime.server.address();
  const host = address.address === '::' || address.address === '0.0.0.0' ? '127.0.0.1' : address.address;
  const origin = `http://${host.includes(':') ? `[${host}]` : host}:${address.port}`;
  mainWindow = new BrowserWindow({
    width: 1280, height: 720,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  // startOperatorServer resolves only when the socket is listening.
  await mainWindow.loadURL(origin);
}

app.whenReady().then(async () => {
  runtime = await startOperatorServer();
  await createWindow();
  app.on('activate', () => { if (!mainWindow) createWindow(); });
}).catch(error => {
  dialog.showErrorBox('Operator could not start', error.message);
  app.quit();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', event => {
  if (!runtime || quitting) return;
  event.preventDefault();
  quitting = true;
  runtime.close().finally(() => app.quit());
});
