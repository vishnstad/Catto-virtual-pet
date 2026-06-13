const { ipcRenderer } = require('electron');

// DOM Elements - Navigation
const navItems = document.querySelectorAll('.nav-item');
const tabContents = document.querySelectorAll('.tab-content');

// DOM Elements - Dashboard
const statusGlow = document.getElementById('status-glow');
const statusLbl = document.getElementById('status-lbl');
const statusDescLbl = document.getElementById('status-desc-lbl');
const tgFollow = document.getElementById('tg-follow');
const tgClickthrough = document.getElementById('tg-clickthrough');
const tgMute = document.getElementById('tg-mute');
const noteInput = document.getElementById('note-input');
const noteUpdateBtn = document.getElementById('note-update-btn');
const noteClearBtn = document.getElementById('note-clear-btn');
const basketTimerSelect = document.getElementById('basket-timer-select');
const basketSleepBtn = document.getElementById('basket-sleep-btn');
const basketWakeupBtn = document.getElementById('basket-wakeup-btn');
const yarnTimerSelect = document.getElementById('yarn-timer-select');
const yarnSpawnBtn = document.getElementById('yarn-spawn-btn');
const yarnClearBtn = document.getElementById('yarn-clear-btn');

// DOM Elements - Pomodoro
const pmoTimeDisplay = document.getElementById('pmo-time-display');
const pmoStateDisplay = document.getElementById('pmo-state-display');
const pmoProgressBar = document.getElementById('pmo-progress-bar');
const pmoStartBtn = document.getElementById('pmo-start-btn');
const pmoPauseBtn = document.getElementById('pmo-pause-btn');
const pmoResetBtn = document.getElementById('pmo-reset-btn');
const pmoSkipBtn = document.getElementById('pmo-skip-btn');
const pmoFocusInput = document.getElementById('pmo-focus-input');
const pmoBreakInput = document.getElementById('pmo-break-input');

// DOM Elements - Alarms
const alarmTitle = document.getElementById('alarm-title');
const alarmInterval = document.getElementById('alarm-interval');
const alarmAddBtn = document.getElementById('alarm-add-btn');
const alarmsUl = document.getElementById('alarms-ul');

// DOM Elements - Customization
const skinOptions = document.querySelectorAll('.skin-option');
const speedSlider = document.getElementById('speed-slider');
const speedVal = document.getElementById('speed-val');
const volumeSlider = document.getElementById('volume-slider');
const volumeVal = document.getElementById('volume-val');
const testMeowBtn = document.getElementById('test-meow-btn');
const stretchIntervalSelect = document.getElementById('stretch-interval-select');
const testStretchBtn = document.getElementById('test-stretch-btn');
const attentionIntervalSelect = document.getElementById('attention-interval-select');
const testAttentionBtn = document.getElementById('test-attention-btn');
const nameInput = document.getElementById('name-input');
const nameUpdateBtn = document.getElementById('name-update-btn');
const scaleSlider = document.getElementById('scale-slider');
const scaleVal = document.getElementById('scale-val');
const deadzoneSlider = document.getElementById('deadzone-slider');
const deadzoneVal = document.getElementById('deadzone-val');

// Local settings state
let settings = ipcRenderer.sendSync('request-settings');
let activeAlarms = [];
let aiLogs = [];

// Initialize Dashboard UI
function initUI() {
  // Sync Toggles
  tgFollow.checked = settings.followCursor;
  tgClickthrough.checked = settings.clickThrough;
  tgMute.checked = (settings.volume === 0);
  
  // Sync Note
  noteInput.value = settings.pinnedNote || '';
  
  // Sync Customization settings
  speedSlider.value = settings.speed;
  speedVal.innerText = `${settings.speed} px`;
  
  volumeSlider.value = Math.round(settings.volume * 100);
  volumeVal.innerText = `${Math.round(settings.volume * 100)}%`;
  
  stretchIntervalSelect.value = settings.stretchInterval;
  if (attentionIntervalSelect) {
    attentionIntervalSelect.value = settings.attentionInterval !== undefined ? settings.attentionInterval : 20;
  }
  if (nameInput) {
    nameInput.value = settings.catName || 'Catto';
  }
  if (scaleSlider) {
    scaleSlider.value = Math.round(settings.scale * 100);
    scaleVal.innerText = `${Math.round(settings.scale * 100)}%`;
  }
  if (deadzoneSlider) {
    deadzoneSlider.value = settings.followDeadZone !== undefined ? settings.followDeadZone : 80;
    deadzoneVal.innerText = `${deadzoneSlider.value} px`;
  }
  
  // Select active skin option
  skinOptions.forEach(opt => {
    opt.classList.remove('active');
    if (opt.getAttribute('data-skin') === settings.skin) {
      opt.classList.add('active');
    }
  });

  // Load Alarms from localStorage
  loadAlarms();
  
  // Query initial Pomodoro status
  ipcRenderer.send('pomodoro-get-status');
}

// Save & Sync Settings
function updateSetting(key, value) {
  settings[key] = value;
  ipcRenderer.send('update-settings', settings);
}

// --- Navigation Tabs ---
navItems.forEach(item => {
  item.addEventListener('click', () => {
    navItems.forEach(i => i.classList.remove('active'));
    tabContents.forEach(c => c.classList.remove('active'));
    
    item.classList.add('active');
    const tabId = item.getAttribute('data-tab');
    document.getElementById(tabId).classList.add('active');
  });
});

// --- Quick Toggles Event Listeners ---
tgFollow.addEventListener('change', () => {
  updateSetting('followCursor', tgFollow.checked);
});

tgClickthrough.addEventListener('change', () => {
  updateSetting('clickThrough', tgClickthrough.checked);
});

tgMute.addEventListener('change', () => {
  const newVol = tgMute.checked ? 0 : 0.5;
  volumeSlider.value = newVol * 100;
  volumeVal.innerText = `${newVol * 100}%`;
  updateSetting('volume', newVol);
});

// --- Sticky Pinned Note Event Listeners ---
noteUpdateBtn.addEventListener('click', () => {
  updateSetting('pinnedNote', noteInput.value.trim());
});

noteClearBtn.addEventListener('click', () => {
  noteInput.value = '';
  updateSetting('pinnedNote', '');
});

// --- Cozy Basket Sleep Event Listeners ---
if (basketSleepBtn) {
  basketSleepBtn.addEventListener('click', () => {
    const minutes = parseInt(basketTimerSelect.value) || 0;
    ipcRenderer.send('trigger-basket-sleep', minutes);
  });
}

if (basketWakeupBtn) {
  basketWakeupBtn.addEventListener('click', () => {
    ipcRenderer.send('trigger-wakeup');
  });
}

// --- Yarn Toy Event Listeners ---
if (yarnSpawnBtn) {
  yarnSpawnBtn.addEventListener('click', () => {
    const minutes = parseInt(yarnTimerSelect.value) || 1;
    ipcRenderer.send('spawn-yarn', minutes);
  });
}

if (yarnClearBtn) {
  yarnClearBtn.addEventListener('click', () => {
    ipcRenderer.send('clear-yarn');
  });
}

// --- Pomodoro Action Handlers ---
pmoStartBtn.addEventListener('click', () => {
  const focusMin = parseInt(pmoFocusInput.value) || 25;
  const breakMin = parseInt(pmoBreakInput.value) || 5;
  
  ipcRenderer.send('pomodoro-start', { focusMin, breakMin });
  
  pmoStartBtn.disabled = true;
  pmoPauseBtn.disabled = false;
  pmoFocusInput.disabled = true;
  pmoBreakInput.disabled = true;
});

pmoPauseBtn.addEventListener('click', () => {
  ipcRenderer.send('pomodoro-pause');
});

pmoResetBtn.addEventListener('click', () => {
  ipcRenderer.send('pomodoro-reset');
  pmoStartBtn.innerText = 'Start';
});

pmoSkipBtn.addEventListener('click', () => {
  ipcRenderer.send('pomodoro-skip');
});

// Sync UI on Pomodoro Tick relay
ipcRenderer.on('pomodoro-tick', (event, { state, timeRemainingStr, percent, isPaused }) => {
  pmoTimeDisplay.innerText = timeRemainingStr;
  pmoProgressBar.style.width = `${percent}%`;
  
  if (state === 'focus') {
    if (isPaused) {
      pmoStateDisplay.innerText = 'Focus Session Paused';
      pmoStateDisplay.style.color = 'var(--accent-orange)';
      pmoStartBtn.innerText = 'Resume';
      pmoStartBtn.disabled = false;
      pmoPauseBtn.disabled = true;
      pmoFocusInput.disabled = true;
      pmoBreakInput.disabled = true;
    } else {
      pmoStateDisplay.innerText = 'Focus Session Active';
      pmoStateDisplay.style.color = 'var(--accent-red)';
      pmoStartBtn.innerText = 'Start';
      pmoStartBtn.disabled = true;
      pmoPauseBtn.disabled = false;
      pmoFocusInput.disabled = true;
      pmoBreakInput.disabled = true;
    }
  } else if (state === 'break') {
    if (isPaused) {
      pmoStateDisplay.innerText = 'Break Time Paused';
      pmoStateDisplay.style.color = 'var(--accent-orange)';
      pmoStartBtn.innerText = 'Resume';
      pmoStartBtn.disabled = false;
      pmoPauseBtn.disabled = true;
      pmoFocusInput.disabled = true;
      pmoBreakInput.disabled = true;
    } else {
      pmoStateDisplay.innerText = 'Break Time';
      pmoStateDisplay.style.color = 'var(--accent-green)';
      pmoStartBtn.innerText = 'Start';
      pmoStartBtn.disabled = true;
      pmoPauseBtn.disabled = false;
      pmoFocusInput.disabled = true;
      pmoBreakInput.disabled = true;
    }
  } else {
    // Idle
    pmoStateDisplay.innerText = 'Focus Session';
    pmoStateDisplay.style.color = 'var(--accent-orange)';
    pmoStartBtn.innerText = 'Start';
    pmoStartBtn.disabled = false;
    pmoPauseBtn.disabled = true;
    pmoFocusInput.disabled = false;
    pmoBreakInput.disabled = false;
  }
});

// --- Alarms / Reminders Logic ---
function loadAlarms() {
  try {
    const raw = localStorage.getItem('catto_alarms');
    activeAlarms = raw ? JSON.parse(raw) : [];
  } catch (e) {
    activeAlarms = [];
  }
  renderAlarmsList();
  syncAlarmsToMain();
}

function saveAlarms() {
  localStorage.setItem('catto_alarms', JSON.stringify(activeAlarms));
  renderAlarmsList();
  syncAlarmsToMain();
}

function syncAlarmsToMain() {
  ipcRenderer.send('sync-alarms', activeAlarms);
}

function renderAlarmsList() {
  alarmsUl.innerHTML = '';
  
  if (activeAlarms.length === 0) {
    alarmsUl.innerHTML = '<li class="empty-list-placeholder">No reminders created yet.</li>';
    return;
  }
  
  activeAlarms.forEach((alarm, index) => {
    const li = document.createElement('li');
    li.className = 'alarm-item';
    li.innerHTML = `
      <div class="alarm-info">
        <span class="alarm-title-lbl">${escapeHTML(alarm.title)}</span>
        <span class="alarm-time-lbl">Every ${alarm.interval} minutes</span>
      </div>
      <div class="alarm-actions">
        <button class="btn-icon-del" data-index="${index}">&times;</button>
      </div>
    `;
    
    // Bind delete action
    li.querySelector('.btn-icon-del').addEventListener('click', (e) => {
      const idx = parseInt(e.target.getAttribute('data-index'));
      activeAlarms.splice(idx, 1);
      saveAlarms();
    });
    
    alarmsUl.appendChild(li);
  });
}

alarmAddBtn.addEventListener('click', () => {
  const title = alarmTitle.value.trim();
  const interval = parseInt(alarmInterval.value) || 30;
  
  if (!title) {
    alert('Please enter a description for the reminder.');
    return;
  }
  
  activeAlarms.push({
    id: Date.now().toString(),
    title,
    interval,
    lastTriggered: Date.now() // set baseline
  });
  
  alarmTitle.value = '';
  alarmInterval.value = '30';
  saveAlarms();
});

// --- AI Integration View Logic Removed for v1.0.0 ---

// --- Customization & Settings Action Handlers ---
// Skin change click listeners
skinOptions.forEach(opt => {
  opt.addEventListener('click', () => {
    skinOptions.forEach(o => o.classList.remove('active'));
    opt.classList.add('active');
    
    const skinName = opt.getAttribute('data-skin');
    updateSetting('skin', skinName);
  });
});

// Speed slider
speedSlider.addEventListener('input', () => {
  const speed = parseInt(speedSlider.value);
  speedVal.innerText = `${speed} px`;
  updateSetting('speed', speed);
});

// Volume slider
volumeSlider.addEventListener('input', () => {
  const volPercent = parseInt(volumeSlider.value);
  volumeVal.innerText = `${volPercent}%`;
  
  tgMute.checked = (volPercent === 0);
  
  // Normalize volume to 0.0 - 1.0 range
  updateSetting('volume', volPercent / 100);
});

// Test meow sound trigger
testMeowBtn.addEventListener('click', () => {
  ipcRenderer.send('trigger-meow');
});

// Stretch Interval dropdown
stretchIntervalSelect.addEventListener('change', () => {
  const minutes = parseInt(stretchIntervalSelect.value);
  updateSetting('stretchInterval', minutes);
});

// Test stretch trigger
testStretchBtn.addEventListener('click', () => {
  ipcRenderer.send('trigger-stretch-test');
});

// Attention interval dropdown
attentionIntervalSelect.addEventListener('change', () => {
  const minutes = parseInt(attentionIntervalSelect.value);
  updateSetting('attentionInterval', minutes);
});

// Test attention trigger
testAttentionBtn.addEventListener('click', () => {
  ipcRenderer.send('trigger-attention-test');
});

// Name Tag Save Listener
nameUpdateBtn.addEventListener('click', () => {
  const newName = nameInput.value.trim();
  updateSetting('catName', newName || 'Catto');
});

// Scale Slider Listener
scaleSlider.addEventListener('input', () => {
  const scalePercent = parseInt(scaleSlider.value);
  scaleVal.innerText = `${scalePercent}%`;
  const newScale = scalePercent / 100;
  updateSetting('scale', newScale);
  
  // Automatically adjust the follow deadzone proportional to the scale!
  const newDeadzone = Math.round(80 * newScale);
  if (deadzoneSlider && deadzoneVal) {
    deadzoneSlider.value = newDeadzone;
    deadzoneVal.innerText = `${newDeadzone} px`;
    updateSetting('followDeadZone', newDeadzone);
  }
});

// Deadzone Slider Listener
deadzoneSlider.addEventListener('input', () => {
  const deadzone = parseInt(deadzoneSlider.value);
  deadzoneVal.innerText = `${deadzone} px`;
  updateSetting('followDeadZone', deadzone);
});

// Settings external updates handler
ipcRenderer.on('settings-changed', (event, newSettings) => {
  settings = newSettings;
  // Reflect changes in form fields (useful if toggled from tray)
  tgFollow.checked = settings.followCursor;
  tgClickthrough.checked = settings.clickThrough;
  tgMute.checked = (settings.volume === 0);
  if (nameInput) {
    nameInput.value = settings.catName || 'Catto';
  }
  if (scaleSlider) {
    scaleSlider.value = Math.round(settings.scale * 100);
    scaleVal.innerText = `${Math.round(settings.scale * 100)}%`;
  }
  if (attentionIntervalSelect) {
    attentionIntervalSelect.value = settings.attentionInterval !== undefined ? settings.attentionInterval : 20;
  }
  
  skinOptions.forEach(opt => {
    opt.classList.remove('active');
    if (opt.getAttribute('data-skin') === settings.skin) {
      opt.classList.add('active');
    }
  });
});

// Helper: Escape HTML to avoid security issues
function escapeHTML(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
}

// Load configurations on initialization
initUI();

function updateStatusCard(state) {
  if (!statusGlow || !statusLbl || !statusDescLbl) return;
  
  let title = 'Idle';
  let desc = 'Watching you work...';
  let glowColor = 'var(--accent-green)';
  let glowStyle = 'var(--glow-green)';
  
  switch(state) {
    case 'idle':
      title = 'Idle';
      desc = 'Watching you work...';
      glowColor = 'var(--accent-green)';
      glowStyle = 'var(--glow-green)';
      break;
    case 'walking':
      title = 'Walking';
      desc = 'Following your cursor...';
      glowColor = 'var(--accent-blue)';
      glowStyle = '0 0 12px rgba(41, 182, 246, 0.5)';
      break;
    case 'typing':
      title = 'Typing';
      desc = 'Coding alongside you! ⌨️';
      glowColor = 'var(--accent-purple)';
      glowStyle = '0 0 12px rgba(171, 71, 188, 0.5)';
      break;
    case 'sleeping':
      title = 'Sleeping';
      desc = 'Shhh... Taking a power nap. 💤';
      glowColor = 'var(--text-muted)';
      glowStyle = '0 0 12px rgba(144, 164, 174, 0.5)';
      break;
    case 'sleeping-basket':
      title = 'Cozy Basket Sleep';
      desc = 'Sleeping cozy in its basket! 🧺💤';
      glowColor = 'var(--accent-purple)';
      glowStyle = '0 0 12px rgba(171, 71, 188, 0.5)';
      break;
    case 'playing-yarn':
      title = 'Chasing Yarn Ball';
      desc = 'Playtime! Batting the red yarn ball! 🧶🔴';
      glowColor = 'var(--accent-red)';
      glowStyle = 'var(--glow-red)';
      break;
    case 'stretching':
      title = 'Stretching';
      desc = 'Arching its back. Yawn~ 🧘';
      glowColor = 'var(--accent-orange)';
      glowStyle = 'var(--glow-orange)';
      break;
    case 'focusing':
      title = 'Focusing';
      desc = 'Hard at work! Keep it up! 🍅';
      glowColor = 'var(--accent-red)';
      glowStyle = 'var(--glow-red)';
      break;
    case 'alert':
      title = 'Alert';
      desc = 'Needs attention! Meow! 🐾';
      glowColor = 'var(--accent-orange)';
      glowStyle = 'var(--glow-orange)';
      break;
    case 'patting':
      title = 'Happy';
      desc = 'Being petted! Purrrrr... ❤️';
      glowColor = 'var(--accent-pink)';
      glowStyle = '0 0 12px rgba(236, 64, 122, 0.5)';
      break;
    case 'rolling':
      title = 'Playful';
      desc = 'Somersault belly rub! Nya~';
      glowColor = 'var(--accent-orange)';
      glowStyle = 'var(--glow-orange)';
      break;
  }
  
  statusLbl.innerText = title;
  statusDescLbl.innerText = desc;
  statusGlow.style.backgroundColor = glowColor;
  statusGlow.style.boxShadow = glowStyle;
}

// Initial status load
try {
  const currentAnimState = ipcRenderer.sendSync('request-current-state');
  updateStatusCard(currentAnimState);
} catch (e) {
  console.error('Failed to load initial status state:', e);
}

// Listen for status updates from main process
ipcRenderer.on('status-update', (event, state) => {
  updateStatusCard(state);
});
