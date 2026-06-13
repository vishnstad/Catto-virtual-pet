const { app, BrowserWindow, screen, ipcMain, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

// Disable GPU hardware acceleration to fix transparency glitches on Windows (commented out to restore visibility on some hybrid GPU systems)
// app.disableHardwareAcceleration();

// Global references to windows and tray
let catWindow = null;
let controlsWindow = null;
let tray = null;
let moveInterval = null;

const SETTINGS_PATH = path.join(app.getPath('userData'), 'settings.json');

// App settings state
let settings = {
  followCursor: true,
  speed: 6, // Easing speed (px per interval)
  skin: 'orange', // orange, tuxedo, black, calico, ghost, robo, lucky, sakura
  volume: 0.5,
  stretchInterval: 60, // minutes
  clickThrough: false,
  pinnedNote: '',
  catName: 'Catto',
  scale: 1.15,
  followDeadZone: 80, // trigger radius (px) before Catto follows
  nameChosen: false // whether name has been user-configured
};

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const data = fs.readFileSync(SETTINGS_PATH, 'utf8');
      if (data.trim() === '') {
        saveSettings();
        return;
      }
      settings = { ...settings, ...JSON.parse(data) };
      console.log('Settings loaded successfully from disk:', settings);
    }
  } catch (e) {
    console.error('Failed to load settings (settings file might be corrupted). Resetting to defaults:', e);
    try {
      fs.renameSync(SETTINGS_PATH, `${SETTINGS_PATH}.bak`);
    } catch (renameErr) {}
    saveSettings();
  }
}

// Global self-healing exception handlers for the Main process
process.on('uncaughtException', (error) => {
  console.error('[Self-Healing] Uncaught Exception caught in Main process:', error);
  try {
    // If the error is related to window boundaries or setPosition, reset Catto to the middle of the screen
    if (error.message && (error.message.includes('position') || error.message.includes('bounds') || error.message.includes('convert') || error.message.includes('argument'))) {
      console.warn('[Self-Healing] Resetting Catto position to safety due to bounds/coordinate error.');
      catX = 300;
      catY = 300;
      safeSetPosition(catX, catY);
    }
    // If Catto gets stuck in a bad state, force reset to idle
    if (currentAnimState === 'playing-yarn' || currentAnimState === 'sleeping-basket') {
      currentAnimState = 'idle';
      lastSentState = 'idle';
      if (catWindow) {
        catWindow.webContents.send('movement-state', { state: 'idle', direction: currentDirection });
      }
    }
  } catch (recoveryError) {
    console.error('[Self-Healing] Failed to execute Main recovery steps:', recoveryError);
  }
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Self-Healing] Unhandled Rejection at Promise:', promise, 'reason:', reason);
});

function saveSettings() {
  try {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
    console.log('Settings saved to disk:', settings);
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
}


// Movement variables
let catX = 100;
let catY = 100;
const catWidth = 180;
const catHeight = 300;
let isMoving = false;
let currentDirection = 'right';
let isDraggingMain = false;
let dragOffset = { x: 0, y: 0 };
let currentAnimState = 'idle'; // idle, walking, typing, stretching, sleeping, alert

// Yarn ball toy variables
let yarnWindow = null;
let isDraggingYarn = false;
let yarnDragOffset = { x: 0, y: 0 };
let yarnX = 0;
let yarnY = 0;
let yarnVx = 0;
let yarnVy = 0;
const yarnWidth = 80;
const yarnHeight = 80;
let yarnTimer = null;
let yarnImpulsePause = 0;

// Helper to set window position safely and prevent NaN / Infinity TypeErrors
function safeSetPosition(x, y) {
  if (!catWindow) return;
  const numX = Number(x);
  const numY = Number(y);
  if (!Number.isFinite(numX) || !Number.isFinite(numY)) {
    console.warn(`[Warning] safeSetPosition was called with invalid/infinite coordinates: x=${x}, y=${y}. Resetting to safety.`);
    catWindow.setPosition(300, 300);
    catX = 300;
    catY = 300;
    return;
  }
  try {
    catWindow.setPosition(Math.round(numX) + 0, Math.round(numY) + 0);
  } catch (err) {
    console.error('[Error] Failed to set window position:', err);
  }
}

// Setup typing reactivity variables
let keyListener = null;
let typingTimeout = null;

// 16x16 pixel cat icon in base64 PNG format for the system tray
const TRAY_ICON_BASE64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAYklEQVQ4T2NkoBAwUqifAcVQMwhgZGSEyTExMKAoIMUYGf7//89AzcCcBEMNINUYGf6hS6JqQDYQDz5gBCmGmeA/A6VREnQAShJD1YCsABmA0iTBkKGrwWcASg2tDSDVGBn+AwAn2y75NqK33AAAAABJRU5ErkJggg==';

const ICON_PATH = path.join(__dirname, 'catto_logo.png');

function getAppIcon(size = 256) {
  try {
    if (fs.existsSync(ICON_PATH)) {
      return nativeImage.createFromPath(ICON_PATH).resize({ width: size, height: size });
    }
  } catch (e) {
    console.error('Failed to load local icon, falling back to base64:', e);
  }
  return nativeImage.createFromDataURL(TRAY_ICON_BASE64);
}

// Send a system notification to the pet window
function sendNotification(title, message, type = 'waiting') {
  if (catWindow) {
    catWindow.webContents.send('notification', { title, message, type });
  }
}

// Global Key Listener Setup
function initGlobalKeyListener() {
  try {
    const { GlobalKeyboardListener } = require('node-global-key-listener');
    keyListener = new GlobalKeyboardListener();
    
    keyListener.addListener((e) => {
      // Only trigger on down events to avoid double trigger
      if (e.state === 'DOWN') {
        // If cat is in sleeping, stretch, or alert modes, don't interrupt unless typing persists
        if (currentAnimState === 'sleeping' || currentAnimState === 'sleeping-basket' || currentAnimState === 'stretching') {
          return;
        }

        // Switch cat state to typing
        if (catWindow) {
          catWindow.webContents.send('typing-start');
        }

        // Clear existing typing timeout
        if (typingTimeout) {
          clearTimeout(typingTimeout);
        }

        // Reset to idle after 1.5 seconds of no typing
        typingTimeout = setTimeout(() => {
          if (catWindow) {
            catWindow.webContents.send('typing-stop');
          }
        }, 1500);
      }
    });
    console.log('Global keyboard hook initialized successfully.');
  } catch (error) {
    console.warn('Could not initialize node-global-key-listener. Typing reactivity will fall back. Error:', error.message);
  }
}

// Window Management
function createCatWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width, height } = primaryDisplay.workAreaSize;

  let scaleFactor = settings.scale || 1.0;
  if (settings.skin === 'batcat' || settings.skin === 'batwoman') {
    scaleFactor *= 1.20;
  }
  const currentWidth = Math.round(catWidth * scaleFactor);
  const currentHeight = Math.round(catHeight * scaleFactor);

  // Position at top left area initially for debugging visibility
  catX = 300;
  catY = 300;

  catWindow = new BrowserWindow({
    width: currentWidth,
    height: currentHeight,
    x: Math.round(catX),
    y: Math.round(catY),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    icon: getAppIcon(256),
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  catWindow.setAlwaysOnTop(true, 'screen-saver');

  console.log(`Catto window created at x: ${Math.round(catX)}, y: ${Math.round(catY)}, size: ${currentWidth}x${currentHeight}`);

  catWindow.loadFile('index.html');
  catWindow.showInactive(); // Force show transparent window without stealing focus

  // Redirect renderer console messages to main process stdout
  catWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log(`[Renderer Console] ${message} (${path.basename(sourceId)}:${line})`);
  });

  // Let click-throughs occur if clickThrough setting is active
  if (settings.clickThrough) {
    catWindow.setIgnoreMouseEvents(true, { forward: true });
  }

  // Handle window drag start, stop, and absolute movement tracking
  ipcMain.on('drag-start', (event, data) => {
    isDraggingMain = true;
    const cursor = screen.getCursorScreenPoint();
    let sX = cursor.x;
    let sY = cursor.y;
    
    if (data && typeof data.screenX === 'number' && !isNaN(data.screenX)) {
      sX = data.screenX;
    }
    if (data && typeof data.screenY === 'number' && !isNaN(data.screenY)) {
      sY = data.screenY;
    }
    
    if (catWindow) {
      const [wX, wY] = catWindow.getPosition();
      dragOffset.x = sX - wX;
      dragOffset.y = sY - wY;
    }
  });

  ipcMain.on('drag-stop', () => {
    isDraggingMain = false;
    if (catWindow) {
      const [wx, wy] = catWindow.getPosition();
      catX = wx;
      catY = wy;
    }
  });

  catWindow.on('closed', () => {
    catWindow = null;
  });
}

function createControlsWindow() {
  if (controlsWindow) {
    controlsWindow.show();
    controlsWindow.focus();
    return;
  }

  controlsWindow = new BrowserWindow({
    width: 850,
    height: 620,
    resizable: false,
    title: 'Catto Control Center',
    icon: getAppIcon(256),
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  // Remove menu
  controlsWindow.setMenu(null);
  controlsWindow.loadFile('controls.html');

  controlsWindow.on('closed', () => {
    controlsWindow = null;
  });
}

// Setup System Tray
function setupTray() {
  const icon = getAppIcon(16);
  tray = new Tray(icon);
  tray.setToolTip('Catto - Cozy Desktop Companion');

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Catto Control Center', click: () => createControlsWindow() },
    { type: 'separator' },
    {
      label: 'Send Catto to Bed 🧺',
      click: () => sendCattoToBed()
    },
    {
      label: 'Wake Catto Up ⏰',
      click: () => wakeCattoUp()
    },
    { type: 'separator' },
    {
      label: 'Follow Cursor',
      type: 'checkbox',
      checked: settings.followCursor,
      click: (item) => {
        settings.followCursor = item.checked;
        syncSettings();
      }
    },
    {
      label: 'Click Through',
      type: 'checkbox',
      checked: settings.clickThrough,
      click: (item) => {
        settings.clickThrough = item.checked;
        if (catWindow) {
          catWindow.setIgnoreMouseEvents(settings.clickThrough, { forward: true });
        }
        syncSettings();
      }
    },
    {
      label: 'Reset Pet Position',
      click: () => {
        const primaryDisplay = screen.getPrimaryDisplay();
        const { width, height } = primaryDisplay.workAreaSize;
        let scaleFactor = settings.scale || 1.0;
        if (settings.skin === 'batcat' || settings.skin === 'batwoman') {
          scaleFactor *= 1.20;
        }
        const currentWidth = Math.round(catWidth * scaleFactor);
        const currentHeight = Math.round(catHeight * scaleFactor);
        catX = width - currentWidth - 100;
        catY = height - currentHeight - 50;
        safeSetPosition(catX, catY);
        isMoving = true; // Force movement check
      }
    },
    { type: 'separator' },
    { label: 'Quit Catto', click: () => app.quit() }
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    createControlsWindow();
  });
}

// Sync settings between processes
function syncSettings() {
  if (catWindow) {
    catWindow.webContents.send('settings-changed', settings);
  }
  if (controlsWindow) {
    controlsWindow.webContents.send('settings-changed', settings);
  }
}

// Set up cursor movement tick with high-performance optimizations
let lastCursorX = 0;
let lastCursorY = 0;
let lastCursorSendTime = 0;
let cachedBounds = null;
let lastSentState = 'idle';
let lastSentDirection = 'right';

function startMovementLoop() {
  if (moveInterval) clearInterval(moveInterval);

  moveInterval = setInterval(() => {
    if (!catWindow) return;

    const cursor = screen.getCursorScreenPoint();
    const now = Date.now();
    const cursorMoved = (cursor.x !== lastCursorX || cursor.y !== lastCursorY);
    
    // Ensure cachedBounds is initialized immediately
    if (!cachedBounds) {
      const display = screen.getDisplayNearestPoint(cursor);
      cachedBounds = display.bounds;
    }

    // Update yarn ball dragging position
    if (isDraggingYarn && yarnWindow) {
      const cursor = screen.getCursorScreenPoint();
      yarnX = cursor.x - yarnDragOffset.x;
      yarnY = cursor.y - yarnDragOffset.y;
      
      // Clamp to screen bounds
      if (yarnX < cachedBounds.x) yarnX = cachedBounds.x;
      if (yarnX > cachedBounds.x + cachedBounds.width - yarnWidth) yarnX = cachedBounds.x + cachedBounds.width - yarnWidth;
      if (yarnY < cachedBounds.y) yarnY = cachedBounds.y;
      if (yarnY > cachedBounds.y + cachedBounds.height - yarnHeight) yarnY = cachedBounds.y + cachedBounds.height - yarnHeight;
      
      try {
        yarnWindow.setPosition(Math.round(yarnX) + 0, Math.round(yarnY) + 0);
      } catch (e) {}
    }
    // Update yarn ball rolling physics
    else if (yarnWindow) {
      yarnX += yarnVx;
      yarnY += yarnVy;
      yarnVx *= 0.88;
      yarnVy *= 0.88;
      
      const minX = cachedBounds.x;
      const maxX = cachedBounds.x + cachedBounds.width - yarnWidth;
      const minY = cachedBounds.y;
      const maxY = cachedBounds.y + cachedBounds.height - yarnHeight;
      
      if (yarnX < minX) {
        yarnX = minX;
        yarnVx = -yarnVx * 0.92;
      } else if (yarnX > maxX) {
        yarnX = maxX;
        yarnVx = -yarnVx * 0.92;
      }
      
      if (yarnY < minY) {
        yarnY = minY;
        yarnVy = -yarnVy * 0.92;
      } else if (yarnY > maxY) {
        yarnY = maxY;
        yarnVy = -yarnVy * 0.92;
      }
      
      if (Math.abs(yarnVx) < 0.05) yarnVx = 0;
      if (Math.abs(yarnVy) < 0.05) yarnVy = 0;
      
      try {
        yarnWindow.setPosition(Math.round(yarnX) + 0, Math.round(yarnY) + 0);
      } catch (e) {}
    }

    // 1. Optimize eye-tracking IPC payload - throttle to max once per 80ms
    if (cursorMoved && (now - lastCursorSendTime > 80)) {
      catWindow.webContents.send('cursor-pos', { x: cursor.x, y: cursor.y });
      lastCursorX = cursor.x;
      lastCursorY = cursor.y;
      lastCursorSendTime = now;
    }

    // 2. Optimize display bounds query - cache display and only re-query on monitor boundary cross
    if (!cachedBounds || 
        cursor.x < cachedBounds.x || 
        cursor.x > cachedBounds.x + cachedBounds.width || 
        cursor.y < cachedBounds.y || 
        cursor.y > cachedBounds.y + cachedBounds.height) {
      const display = screen.getDisplayNearestPoint(cursor);
      cachedBounds = display.bounds; // Restrict Catto to the full physical screen resolution (including taskbar)
    }

    // Batting pause check
    if (yarnImpulsePause > 0 && yarnWindow) {
      yarnImpulsePause--;
      const newState = 'playing-yarn';
      if (newState !== lastSentState) {
        catWindow.webContents.send('movement-state', { state: newState, direction: currentDirection });
        lastSentState = newState;
      }
      return;
    }

    if (isDraggingMain) {
      if (isMoving) {
        isMoving = false;
        const newState = 'idle';
        if (newState !== lastSentState) {
          catWindow.webContents.send('movement-state', { state: newState, direction: currentDirection });
          lastSentState = newState;
        }
      }
      
      // Absolute dragging calculation using screen cursor coordinates
      catX = cursor.x - dragOffset.x;
      catY = cursor.y - dragOffset.y;
      
      const scale = settings.scale || 1.0;
      const currentWidth = Math.round(catWidth * scale);
      const currentHeight = Math.round(catHeight * scale);
      
      // Clamping bounds to the visible bounds (cachedBounds)
      const minX = cachedBounds.x - Math.round(currentWidth * 0.5);
      const maxX = cachedBounds.x + cachedBounds.width - Math.round(currentWidth * 0.5);
      const minY = cachedBounds.y - (currentHeight - Math.round(132 * scale)) - 30;
      const maxY = cachedBounds.y + cachedBounds.height - Math.round(currentHeight * 0.5);

      if (catX < minX) catX = minX;
      if (catX > maxX) catX = maxX;
      if (catY < minY) catY = minY;
      if (catY > maxY) catY = maxY;
      
      safeSetPosition(catX, catY);
      return;
    }

    // 2.5. Suspend follow cursor behavior if the Control Center window is focused or if the cursor is currently inside its bounds (unless Catto is actively chasing yarn)
    if (!yarnWindow && controlsWindow && !controlsWindow.isDestroyed() && controlsWindow.isVisible()) {
      const isFocused = controlsWindow.isFocused();
      const bounds = controlsWindow.getBounds();
      const isHovered = (cursor.x >= bounds.x && cursor.x <= bounds.x + bounds.width &&
                         cursor.y >= bounds.y && cursor.y <= bounds.y + bounds.height);
      if (isFocused || isHovered) {
        if (isMoving) {
          isMoving = false;
          const newState = 'idle';
          if (newState !== lastSentState) {
            catWindow.webContents.send('movement-state', { state: newState, direction: currentDirection });
            lastSentState = newState;
          }
        }
        return;
      }
    }

    if ((!settings.followCursor && !yarnWindow) || currentAnimState === 'sleeping' || currentAnimState === 'sleeping-basket' || currentAnimState === 'stretching') {
      if (isMoving) {
        isMoving = false;
        const newState = 'idle';
        if (newState !== lastSentState) {
          catWindow.webContents.send('movement-state', { state: newState, direction: currentDirection });
          lastSentState = newState;
        }
      }
      return;
    }

    // 3. Optimize native calls - use cached catX/catY instead of catWindow.getPosition()
    const wX = catX;
    const wY = catY;
    
    // Account for current scale in positioning calculations
    const scale = settings.scale || 1.0;
    const currentWidth = Math.round(catWidth * scale);
    const currentHeight = Math.round(catHeight * scale);

    let targetX = cursor.x - (currentWidth / 2);
    // Sit slightly below the cursor so the cursor rests on the cat's head area (mathematically identical to old scale anchor)
    let targetY = cursor.y - currentHeight + Math.round(132 * scale);

    if (yarnWindow && !isDraggingMain) {
      // Sit centered and slightly below the yarn ball
      targetX = yarnX + (yarnWidth / 2) - (currentWidth / 2);
      targetY = yarnY + (yarnHeight / 2) - currentHeight + Math.round(88 * scale);
    }

    const dx = targetX - wX;
    const dy = targetY - wY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    // Hysteresis threshold logic:
    // If already moving, use stopThreshold (6) to trail closely.
    // If stationary, use startThreshold (followDeadZone * scale) to create a dead zone.
    const deadZoneRadius = settings.followDeadZone !== undefined ? settings.followDeadZone : 80;
    const startThreshold = yarnWindow ? 10 : (deadZoneRadius * scale);
    const stopThreshold = Math.max(3, Math.round(6 * scale));
    const threshold = isMoving ? stopThreshold : startThreshold;

    // Skip movement tick only if Catto is stationary, the cursor has stopped, there is no yarn, and the cursor is within the deadzone
    if (!isDraggingMain && !cursorMoved && !isMoving && !yarnWindow && dist <= threshold) {
      return;
    }

    if (dist > threshold) {
      isMoving = true;
      currentDirection = dx > 0 ? 'right' : 'left';
      
      // Dynamic speed cap based on distance:
      // If the cat is far from the cursor, let it run (higher speed cap).
      // If the cat is close, let it walk smoothly (standard speed cap).
      // We scale maxSpeed and catch-up distance thresholds with companion scale so larger cats walk faster and start running earlier.
      let maxSpeed = settings.speed * scale;
      if (dist > 150 * scale) {
        maxSpeed = settings.speed * 3.5 * scale; // Catch up fast!
      } else if (dist > 80 * scale) {
        maxSpeed = settings.speed * 2.0 * scale;
      }
      
      // If chasing yarn, let Catto run a bit faster and more excited!
      if (yarnWindow) {
        maxSpeed = Math.max(maxSpeed, 10 * scale);
      }
      
      const step = Math.min(dist * 0.12, maxSpeed);
      const moveX = (dx / dist) * step;
      const moveY = (dy / dist) * step;

      catX += moveX;
      catY += moveY;
      
      // If we just moved close enough to the yarn ball, trigger a bat!
      if (yarnWindow && !isDraggingMain && dist < 42 && yarnImpulsePause <= 0) {
        const catCenterX = catX + currentWidth / 2;
        const catCenterY = catY + currentHeight * 0.4;
        const yarnCenterX = yarnX + yarnWidth / 2;
        const yarnCenterY = yarnY + yarnHeight / 2;
        
        let impulseDx = yarnCenterX - catCenterX;
        let impulseDy = yarnCenterY - catCenterY;
        let impulseDist = Math.sqrt(impulseDx * impulseDx + impulseDy * impulseDy) || 1;
        
        impulseDx /= impulseDist;
        impulseDy /= impulseDist;
        
        const launchSpeed = 12 + Math.random() * 8;
        const angleOffset = (Math.random() - 0.5) * 0.4;
        const cos = Math.cos(angleOffset);
        const sin = Math.sin(angleOffset);
        
        yarnVx = (impulseDx * cos - impulseDy * sin) * launchSpeed;
        yarnVy = (impulseDx * sin + impulseDy * cos) * launchSpeed;
        
        yarnImpulsePause = 20; // 20 frames of swiping paws (~600ms)
        
        if (catWindow) {
          catWindow.webContents.send('play-meow');
          catWindow.webContents.send('movement-state', { state: 'playing-yarn', direction: currentDirection });
        }
      }

      // Clamping bounds to the visible bounds (cachedBounds)
      const minX = cachedBounds.x - Math.round(currentWidth * 0.5);
      const maxX = cachedBounds.x + cachedBounds.width - Math.round(currentWidth * 0.5);
      const minY = cachedBounds.y - (currentHeight - Math.round(132 * scale)) - 30;
      const maxY = cachedBounds.y + cachedBounds.height - Math.round(currentHeight * 0.5);

      if (catX < minX) catX = minX;
      if (catX > maxX) catX = maxX;
      if (catY < minY) catY = minY;
      if (catY > maxY) catY = maxY;

      safeSetPosition(catX, catY);
      
      const newState = 'walking';
      if (newState !== lastSentState || currentDirection !== lastSentDirection) {
        catWindow.webContents.send('movement-state', { state: newState, direction: currentDirection });
        lastSentState = newState;
        lastSentDirection = currentDirection;
      }
    } else {
      if (isMoving) {
        isMoving = false;
        const newState = 'idle';
        if (newState !== lastSentState) {
          catWindow.webContents.send('movement-state', { state: newState, direction: currentDirection });
          lastSentState = newState;
        }
      }
    }
  }, 32); // ~30 FPS tracking loop for smooth visual animation
}

// IPC listener bindings
ipcMain.on('request-settings', (event) => {
  event.returnValue = settings;
});

ipcMain.on('update-settings', (event, newSettings) => {
  const oldInterval = settings.stretchInterval;
  const oldAttentionInterval = settings.attentionInterval;
  const oldScale = settings.scale || 1.0;
  const oldSkin = settings.skin;
  settings = { ...settings, ...newSettings };
  
  if (catWindow && settings.clickThrough !== undefined) {
    catWindow.setIgnoreMouseEvents(settings.clickThrough, { forward: true });
  }
  
  if (catWindow && (settings.scale !== oldScale || settings.skin !== oldSkin)) {
    let oldScaleFactor = oldScale || 1.0;
    if (oldSkin === 'batcat' || oldSkin === 'batwoman') {
      oldScaleFactor *= 1.20;
    }
    let newScaleFactor = settings.scale || 1.0;
    if (settings.skin === 'batcat' || settings.skin === 'batwoman') {
      newScaleFactor *= 1.20;
    }

    const oldWidth = Math.round(catWidth * oldScaleFactor);
    const oldHeight = Math.round(catHeight * oldScaleFactor);
    const newWidth = Math.round(catWidth * newScaleFactor);
    const newHeight = Math.round(catHeight * newScaleFactor);
    
    // Calculate constant bottom-center anchor coordinates
    const centerX = catX + oldWidth / 2;
    const bottomY = catY + oldHeight;
    
    const newX = Math.round(centerX - newWidth / 2);
    const newY = Math.round(bottomY - newHeight);
    
    try {
      catWindow.setBounds({
        x: newX,
        y: newY,
        width: newWidth,
        height: newHeight
      });
    } catch (err) {
      console.error('[Error] Failed to set window bounds:', err);
    }
    
    catX = newX;
    catY = newY;
  }
  
  if (oldInterval !== settings.stretchInterval) {
    resetStretchTimer();
  }
  if (oldAttentionInterval !== settings.attentionInterval) {
    resetAttentionTimer();
  }
  saveSettings();
  syncSettings();
});

ipcMain.on('set-ignore-mouse-events', (event, ignore, options) => {
  if (settings.clickThrough) {
    // If global click-through is enabled, always ignore
    catWindow.setIgnoreMouseEvents(true, { forward: true });
    return;
  }
  catWindow.setIgnoreMouseEvents(ignore, options);
});

ipcMain.on('open-controls', () => {
  createControlsWindow();
});

ipcMain.on('get-window-position', (event) => {
  if (catWindow) {
    event.returnValue = catWindow.getPosition();
  } else {
    event.returnValue = [0, 0];
  }
});

ipcMain.on('set-anim-state', (event, state) => {
  currentAnimState = state;
  lastSentState = state; // Keep in sync
  if (controlsWindow) {
    controlsWindow.webContents.send('status-update', state);
  }
});

// Pomodoro Timer Engine
let pmoTimer = null;
let pmoState = 'idle'; // idle, focus, break
let pmoTimeRemaining = 0;
let pmoTotalDuration = 0;
let pmoFocusDuration = 25 * 60;
let pmoBreakDuration = 5 * 60;

function sendPomodoroTick() {
  const minutes = Math.floor(pmoTimeRemaining / 60);
  const seconds = pmoTimeRemaining % 60;
  const timeStr = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  const percent = pmoTotalDuration > 0 ? (pmoTimeRemaining / pmoTotalDuration) * 100 : 0;
  
  const data = {
    state: pmoState,
    timeRemainingStr: timeStr,
    percent: percent,
    timeRemaining: pmoTimeRemaining,
    isPaused: pmoTimer === null && pmoState !== 'idle'
  };
  
  if (catWindow) catWindow.webContents.send('pomodoro-tick', data);
  if (controlsWindow) controlsWindow.webContents.send('pomodoro-tick', data);
}

function tickPomodoro() {
  if (pmoTimeRemaining > 0) {
    pmoTimeRemaining--;
    sendPomodoroTick();
  } else {
    // Switch states
    if (pmoState === 'focus') {
      pmoState = 'break';
      pmoTimeRemaining = pmoBreakDuration;
      pmoTotalDuration = pmoBreakDuration;
      sendNotification('Pomodoro', 'Time for a break! Focus session finished. 💤', 'waiting');
    } else if (pmoState === 'break') {
      pmoState = 'focus';
      pmoTimeRemaining = pmoFocusDuration;
      pmoTotalDuration = pmoFocusDuration;
      sendNotification('Pomodoro', 'Time to focus! Break finished. 🍅', 'waiting');
    }
    sendPomodoroTick();
  }
}

ipcMain.on('pomodoro-start', (event, { focusMin, breakMin }) => {
  pmoFocusDuration = focusMin * 60;
  pmoBreakDuration = breakMin * 60;
  
  if (pmoState === 'idle') {
    pmoState = 'focus';
    pmoTimeRemaining = pmoFocusDuration;
    pmoTotalDuration = pmoFocusDuration;
  }
  
  if (pmoTimer) clearInterval(pmoTimer);
  pmoTimer = setInterval(tickPomodoro, 1000);
  
  sendPomodoroTick();
});

ipcMain.on('pomodoro-pause', () => {
  if (pmoTimer) {
    clearInterval(pmoTimer);
    pmoTimer = null;
  }
  sendPomodoroTick();
});

ipcMain.on('pomodoro-reset', () => {
  if (pmoTimer) {
    clearInterval(pmoTimer);
    pmoTimer = null;
  }
  pmoState = 'idle';
  pmoTimeRemaining = 0;
  pmoTotalDuration = 0;
  sendPomodoroTick();
});

ipcMain.on('pomodoro-skip', () => {
  if (pmoState === 'focus') {
    pmoState = 'break';
    pmoTimeRemaining = pmoBreakDuration;
    pmoTotalDuration = pmoBreakDuration;
  } else if (pmoState === 'break') {
    pmoState = 'focus';
    pmoTimeRemaining = pmoFocusDuration;
    pmoTotalDuration = pmoFocusDuration;
  }
  sendPomodoroTick();
});

ipcMain.on('pomodoro-get-status', (event) => {
  sendPomodoroTick();
});

// Stretch Reminder Engine
let stretchTimer = null;

function resetStretchTimer() {
  if (stretchTimer) clearInterval(stretchTimer);
  if (settings.stretchInterval > 0) {
    stretchTimer = setInterval(() => {
      if (catWindow) {
        catWindow.webContents.send('stretch-reminder');
      }
    }, settings.stretchInterval * 60 * 1000);
    console.log(`Stretch timer reset to run every ${settings.stretchInterval} minutes.`);
  }
}

ipcMain.on('trigger-stretch-test', () => {
  if (catWindow) {
    catWindow.webContents.send('stretch-reminder');
  }
});

// Attention Reminder Engine
let attentionTimer = null;

function resetAttentionTimer() {
  if (attentionTimer) clearInterval(attentionTimer);
  if (settings.attentionInterval > 0) {
    attentionTimer = setInterval(() => {
      // Only crave attention if we are not in high-priority modes
      if (currentAnimState === 'sleeping' || currentAnimState === 'sleeping-basket' || currentAnimState === 'focusing' || currentAnimState === 'stretching' || currentAnimState === 'alert' || currentAnimState === 'patting' || currentAnimState === 'rolling') {
        return;
      }
      if (catWindow) {
        catWindow.webContents.send('crave-attention');
      }
    }, settings.attentionInterval * 60 * 1000);
    console.log(`Attention timer reset to run every ${settings.attentionInterval} minutes.`);
  }
}

ipcMain.on('trigger-attention-test', () => {
  if (catWindow) {
    catWindow.webContents.send('crave-attention');
  }
});

// Alarms Scheduler Engine
let activeAlarms = [];
let alarmsCheckTimer = null;

function startAlarmsScheduler() {
  if (alarmsCheckTimer) clearInterval(alarmsCheckTimer);
  alarmsCheckTimer = setInterval(() => {
    const now = Date.now();
    let updated = false;
    
    activeAlarms.forEach(alarm => {
      const elapsedMs = now - alarm.lastTriggered;
      const intervalMs = alarm.interval * 60 * 1000;
      
      if (elapsedMs >= intervalMs) {
        alarm.lastTriggered = now;
        updated = true;
        
        // Trigger alarm alert
        sendNotification('Alarm', `Time to: ${alarm.title}!`, 'waiting');
      }
    });
  }, 10000); // Check every 10 seconds for triggers
}

ipcMain.on('sync-alarms', (event, alarms) => {
  activeAlarms = alarms;
  console.log(`Synced ${activeAlarms.length} active alarms.`);
});

ipcMain.on('trigger-meow', () => {
  if (catWindow) {
    catWindow.webContents.send('play-meow');
  }
});

let sleepTimeout = null;

function sendCattoToBed(durationMinutes = 0) {
  if (!catWindow) return;
  
  if (sleepTimeout) {
    clearTimeout(sleepTimeout);
    sleepTimeout = null;
  }
  
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width } = primaryDisplay.workAreaSize;
  let scaleFactor = settings.scale || 1.0;
  if (settings.skin === 'batcat' || settings.skin === 'batwoman') {
    scaleFactor *= 1.20;
  }
  const currentWidth = Math.round(catWidth * scaleFactor);
  
  // Position at top right
  catX = width - currentWidth - 100;
  catY = 50;
  safeSetPosition(catX, catY);
  
  currentAnimState = 'sleeping-basket';
  lastSentState = 'sleeping-basket';
  catWindow.webContents.send('movement-state', { state: 'sleeping-basket', direction: currentDirection });
  if (controlsWindow) {
    controlsWindow.webContents.send('status-update', 'sleeping-basket');
  }
  
  let timeMsg = 'Shhh... Catto is sleeping in its basket! 🧺💤';
  if (durationMinutes > 0) {
    timeMsg = `Shhh... Catto is sleeping in its basket for ${durationMinutes} minute${durationMinutes > 1 ? 's' : ''}! 🧺💤`;
    sleepTimeout = setTimeout(() => {
      wakeCattoUp();
    }, durationMinutes * 60 * 1000);
  }
  
  sendNotification('Basket Sleep', timeMsg, 'sleeping');
}

function wakeCattoUp() {
  if (!catWindow) return;
  
  if (sleepTimeout) {
    clearTimeout(sleepTimeout);
    sleepTimeout = null;
  }
  
  currentAnimState = 'idle';
  lastSentState = 'idle';
  catWindow.webContents.send('movement-state', { state: 'idle', direction: currentDirection });
  if (controlsWindow) {
    controlsWindow.webContents.send('status-update', 'idle');
  }
  sendNotification('Catto', 'Yawwwn! Good morning! ☀️🐾', 'waiting');
}

ipcMain.on('trigger-basket-sleep', (event, durationMinutes) => {
  sendCattoToBed(durationMinutes);
});
ipcMain.on('trigger-wakeup', wakeCattoUp);

ipcMain.on('request-current-state', (event) => {
  event.returnValue = currentAnimState;
});

// Yarn Toy Helpers & IPC Listeners
function createYarnWindow(durationMinutes = 3) {
  if (yarnWindow) {
    resetYarnTimer(durationMinutes);
    return;
  }
  
  const scale = settings.scale || 1.0;
  const currentWidth = Math.round(catWidth * scale);
  const catCenterX = catX + currentWidth / 2;
  const catBottomY = catY + Math.round(catHeight * scale);
  
  if (currentDirection === 'right') {
    yarnX = catCenterX + 120 - (yarnWidth / 2);
  } else {
    yarnX = catCenterX - 120 - (yarnWidth / 2);
  }
  yarnY = catBottomY - 80;
  
  // Make sure it's within bounds
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const bounds = display.bounds;
  if (yarnX < bounds.x) yarnX = bounds.x + 50;
  if (yarnX > bounds.x + bounds.width - yarnWidth) yarnX = bounds.x + bounds.width - yarnWidth - 50;
  if (yarnY < bounds.y) yarnY = bounds.y + 50;
  if (yarnY > bounds.y + bounds.height - yarnHeight) yarnY = bounds.y + bounds.height - yarnHeight - 50;
  
  yarnVx = 0;
  yarnVy = 0;
  yarnImpulsePause = 0;

  yarnWindow = new BrowserWindow({
    width: yarnWidth,
    height: yarnHeight,
    x: Math.round(yarnX),
    y: Math.round(yarnY),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  yarnWindow.setAlwaysOnTop(true, 'screen-saver');
  yarnWindow.loadFile('yarn.html');

  yarnWindow.on('closed', () => {
    yarnWindow = null;
  });

  resetYarnTimer(durationMinutes);
  
  if (controlsWindow) {
    controlsWindow.webContents.send('status-update', 'playing-yarn');
  }
}

function resetYarnTimer(durationMinutes) {
  if (yarnTimer) clearTimeout(yarnTimer);
  if (durationMinutes > 0) {
    yarnTimer = setTimeout(() => {
      clearYarnBall();
    }, durationMinutes * 60 * 1000);
  }
}

function clearYarnBall() {
  if (yarnTimer) {
    clearTimeout(yarnTimer);
    yarnTimer = null;
  }
  if (yarnWindow) {
    try {
      yarnWindow.webContents.send('fade-out');
    } catch (e) {}
    const winToClose = yarnWindow;
    yarnWindow = null;
    setTimeout(() => {
      try {
        winToClose.close();
      } catch (e) {}
    }, 300);
  }
  if (currentAnimState === 'playing-yarn') {
    currentAnimState = 'idle';
    lastSentState = 'idle';
    if (catWindow) {
      catWindow.webContents.send('movement-state', { state: 'idle', direction: currentDirection });
    }
    if (controlsWindow) {
      controlsWindow.webContents.send('status-update', 'idle');
    }
  }
}

ipcMain.on('yarn-drag-start', (event, data) => {
  isDraggingYarn = true;
  const cursor = screen.getCursorScreenPoint();
  let sX = cursor.x;
  let sY = cursor.y;
  if (data && typeof data.screenX === 'number' && !isNaN(data.screenX)) {
    sX = data.screenX;
  }
  if (data && typeof data.screenY === 'number' && !isNaN(data.screenY)) {
    sY = data.screenY;
  }
  if (yarnWindow) {
    const [wX, wY] = yarnWindow.getPosition();
    yarnDragOffset.x = sX - wX;
    yarnDragOffset.y = sY - wY;
  }
});

ipcMain.on('yarn-drag-stop', () => {
  isDraggingYarn = false;
  if (yarnWindow) {
    const [wx, wy] = yarnWindow.getPosition();
    yarnX = wx;
    yarnY = wy;
  }
});

ipcMain.on('spawn-yarn', (event, durationMinutes) => {
  createYarnWindow(durationMinutes);
});

ipcMain.on('clear-yarn', () => {
  clearYarnBall();
});

// App Lifecycle
app.whenReady().then(() => {
  loadSettings();
  createCatWindow();
  setupTray();
  createControlsWindow(); // Open Control Center automatically on startup to ensure user visibility
  startMovementLoop();
  initGlobalKeyListener();
  resetStretchTimer();
  resetAttentionTimer();
  startAlarmsScheduler();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createCatWindow();
    }
  });
});

app.on('window-all-closed', () => {
  // Keep running in system tray
  if (process.platform !== 'darwin') {
    // We don't quit on window close, only via tray
  }
});

app.on('will-quit', () => {
  if (moveInterval) clearInterval(moveInterval);
});
