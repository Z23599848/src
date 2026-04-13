import { app, BrowserWindow } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';

// Convert ESM module URLs to file paths
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Boot up the Express Server dynamically
import('./server.js').catch(err => {
    console.error("Failed to boot backend server:", err);
});

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#18181b', // matches bg-zinc-900
      symbolColor: '#74b1be'
    },
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  // Give the server time to start up
  setTimeout(() => {
     mainWindow.loadURL('http://localhost:8080');
  }, 1500);

  mainWindow.on('closed', function () {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', function () {
    if (mainWindow === null) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
