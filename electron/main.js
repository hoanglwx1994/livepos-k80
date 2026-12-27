const { app, BrowserWindow, Tray, Menu, dialog, shell, nativeImage } = require('electron');
const path = require('path');

// Persist store.json inside %APPDATA%\LivePOS-K80 so auto-updates NEVER erase user data/settings
process.env.LIVEPOS_DATA_DIR = path.join(app.getPath('userData'), 'data');

const PORT = Number(process.env.PORT) || 3000;
const { startServer } = require('../server');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let serverHandle = null;

// Single-instance lock so user doesn't accidentally launch 2 copies on port 3000
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function setupAutoUpdater() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('update-downloaded', (info) => {
      dialog
        .showMessageBox(mainWindow, {
          type: 'info',
          title: 'LivePOS K80 - Có bản cập nhật mới',
          message: `Đã tải xong phiên bản mới (${info.version}).`,
          detail: 'Bấm "Cập nhật ngay" để khởi động lại phần mềm (mọi dữ liệu & cài đặt đều được giữ nguyên).',
          buttons: ['Cập nhật ngay', 'Để sau'],
          defaultId: 0
        })
        .then(({ response }) => {
          if (response === 0) {
            isQuitting = true;
            autoUpdater.quitAndInstall();
          }
        });
    });

    autoUpdater.on('error', (err) => {
      console.error('Auto-updater error:', err.message);
    });

    // Check on startup and every 2 hours
    autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    setInterval(() => {
      autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    }, 2 * 60 * 60 * 1000);
  } catch (err) {
    console.warn('Auto-updater not available:', err.message);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 480,
    height: 820,
    minWidth: 380,
    minHeight: 600,
    title: 'LivePOS K80 - Chốt đơn Livestream',
    icon: path.join(__dirname, 'tray-icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  mainWindow.loadURL(`http://localhost:${PORT}`);

  // Allow Facebook OAuth popups/redirects inside window, external non-FB links open in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://www.facebook.com') || url.startsWith(`http://localhost:${PORT}`)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Closing the window hides it to Windows System Tray so phones stay connected!
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'tray-icon.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.setToolTip(`LivePOS K80 (Đang chạy cổng ${PORT})`);

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Mở LivePOS K80',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    {
      label: 'Mở bằng trình duyệt Chrome/Edge',
      click: () => shell.openExternal(`http://localhost:${PORT}`)
    },
    { type: 'separator' },
    {
      label: 'Khởi động cùng Windows',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
      }
    },
    { type: 'separator' },
    {
      label: 'Thoát hoàn toàn',
      click: () => {
        isQuitting = true;
        if (serverHandle?.stopPolling) serverHandle.stopPolling();
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(async () => {
  try {
    serverHandle = await startServer(PORT);
  } catch (err) {
    dialog.showErrorBox('Không thể khởi động LivePOS K80', `Cổng ${PORT} đang bị chiếm hoặc lỗi hệ thống:\n${err.message}`);
    app.quit();
    return;
  }

  createWindow();
  createTray();
  setupAutoUpdater();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (serverHandle?.stopPolling) serverHandle.stopPolling();
});
