const { ipcRenderer } = require('electron');

// Global self-healing exception handlers for the Renderer process
window.onerror = function (message, source, lineno, colno, error) {
  console.error('[Self-Healing] Uncaught Error in Renderer:', message, 'at', source, 'line', lineno);
  try {
    const appContainer = document.getElementById('cat-app');
    if (appContainer) {
      appContainer.className = appContainer.className.split(' ').filter(c => !c.startsWith('state-')).join(' ');
      appContainer.classList.add('state-idle');
    }
    currentAppState = 'idle';
    const bubble = document.getElementById('speech-bubble');
    if (bubble) bubble.classList.add('hidden');
  } catch (recoveryError) {
    console.error('[Self-Healing] Failed to execute Renderer recovery steps:', recoveryError);
  }
  return true; // Prevent default error dialogue / browser crash
};

window.addEventListener('unhandledrejection', (event) => {
  console.error('[Self-Healing] Unhandled Promise Rejection in Renderer:', event.reason);
  event.preventDefault(); // Prevent default browser logging
});

// DOM Elements
const catApp = document.getElementById('cat-app');
const catContainer = document.getElementById('cat-container');
const speechBubble = document.getElementById('speech-bubble');
const bubbleTitle = document.getElementById('bubble-title');
const bubbleText = document.getElementById('bubble-text');
const bubbleCloseBtn = document.getElementById('bubble-close-btn');
const bubbleActionContainer = document.getElementById('bubble-action-container');
const bubbleActionBtn = document.getElementById('bubble-action-btn');
const pinnedNote = document.getElementById('pinned-note');
const pinnedNoteText = document.getElementById('pinned-note-text');
const pomodoroRingContainer = document.getElementById('pomodoro-ring-container');
const pomodoroProgressPath = document.getElementById('pomodoro-progress-path');
const nameTag = document.getElementById('name-tag');
const swingBody = document.getElementById('swing-body');

// State tracking
let currentAppState = 'idle'; // idle, walking, typing, stretching, sleeping, focusing, alert
let currentDirection = 'right';
let isDragging = false;
let startX = 0;
let startY = 0;
let settings = ipcRenderer.sendSync('request-settings');
let speechBubbleTimer = null;
let currentAILink = false;
let cachedContainerRect = null;

// Pendulum physics variables
let swingAngle = 0;
let swingVelocity = 0;
let lastWindowX = window.screenX;
let swingAnimationFrame = null;
let giggleInterval = null;
let lastFastGiggleTime = 0;

const GIGGLE_PHRASES = [
  "Hehehe, that tickles! 🐾",
  "Giggle giggle~ 😸",
  "Wheee! 🐾",
  "Ahaha, stop! (=^･ω･^=)",
  "Higher! Wheee~ 🎈",
  "Ticklish! Hehe ❤️"
];

// Audio context for synthesizer
let audioCtx = null;

function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
}

// 8-bit Retro Meow Synthesizer
function playMeowSound() {
  try {
    initAudio();
    if (settings.volume === 0 || audioCtx.state === 'suspended') return;

    const osc1 = audioCtx.createOscillator();
    const osc2 = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();

    osc1.type = 'triangle';
    osc2.type = 'sine';

    const now = audioCtx.currentTime;

    // Cute pitch sweep representing a high-pitched meow
    osc1.frequency.setValueAtTime(600, now);
    osc1.frequency.exponentialRampToValueAtTime(1000, now + 0.06);
    osc1.frequency.exponentialRampToValueAtTime(800, now + 0.22);

    osc2.frequency.setValueAtTime(600, now);
    osc2.frequency.exponentialRampToValueAtTime(1000, now + 0.06);
    osc2.frequency.exponentialRampToValueAtTime(800, now + 0.22);

    // Volume envelope
    gainNode.gain.setValueAtTime(0, now);
    gainNode.gain.linearRampToValueAtTime(settings.volume * 0.4, now + 0.04);
    gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.22);

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.24);
    osc2.stop(now + 0.24);
  } catch (err) {
    console.error('Audio synthesizer error:', err);
  }
}

// Retro Double-Chirp Alarm Synthesizer
function playAlarmSound() {
  try {
    initAudio();
    if (settings.volume === 0 || audioCtx.state === 'suspended') return;

    const now = audioCtx.currentTime;
    
    // Play two chirps in quick succession
    for (let i = 0; i < 2; i++) {
      const timeOffset = i * 0.16;
      const osc = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now + timeOffset);
      osc.frequency.exponentialRampToValueAtTime(1040, now + timeOffset + 0.08);

      gainNode.gain.setValueAtTime(0, now + timeOffset);
      gainNode.gain.linearRampToValueAtTime(settings.volume * 0.4, now + timeOffset + 0.02);
      gainNode.gain.exponentialRampToValueAtTime(0.01, now + timeOffset + 0.12);

      osc.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      osc.start(now + timeOffset);
      osc.stop(now + timeOffset + 0.14);
    }
  } catch (err) {
    console.error('Audio synthesizer error:', err);
  }
}

// Retro Chiptune Purr Synthesizer with throttling
let lastPurrTime = 0;

function playPurrSound() {
  const nowMs = Date.now();
  if (nowMs - lastPurrTime < 750) return; // Throttle sound playback
  lastPurrTime = nowMs;

  try {
    initAudio();
    if (settings.volume === 0 || audioCtx.state === 'suspended') return;

    const osc = audioCtx.createOscillator();
    const lfo = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    const lfoGain = audioCtx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(55, audioCtx.currentTime); // Low purring hum (55 Hz)

    // LFO to modulate volume for a rumbling/vibrating effect
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(15, audioCtx.currentTime); // 15 Hz vibration

    lfoGain.gain.setValueAtTime(settings.volume * 0.15, audioCtx.currentTime);

    // Modulate gain
    gainNode.gain.setValueAtTime(settings.volume * 0.15, audioCtx.currentTime);
    
    lfo.connect(lfoGain);
    lfoGain.connect(gainNode.gain);
    
    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    const now = audioCtx.currentTime;
    osc.start(now);
    lfo.start(now);

    const duration = 0.7;
    // Smooth fade out
    gainNode.gain.setValueAtTime(settings.volume * 0.15, now + duration - 0.15);
    gainNode.gain.linearRampToValueAtTime(0, now + duration);

    osc.stop(now + duration);
    lfo.stop(now + duration);
  } catch (err) {
    console.error('Audio purr synthesizer error:', err);
  }
}

// Retro 8-bit Giggle Synthesizer
function playGiggleSound() {
  try {
    initAudio();
    if (settings.volume === 0 || audioCtx.state === 'suspended') return;

    const now = audioCtx.currentTime;
    // Play 3 rapid, rising high-pitched chirps
    for (let i = 0; i < 3; i++) {
      const timeOffset = i * 0.08;
      const osc = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(800 + (i * 100), now + timeOffset);
      osc.frequency.exponentialRampToValueAtTime(1200 + (i * 100), now + timeOffset + 0.04);

      gainNode.gain.setValueAtTime(0, now + timeOffset);
      gainNode.gain.linearRampToValueAtTime(settings.volume * 0.3, now + timeOffset + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.01, now + timeOffset + 0.05);

      osc.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      osc.start(now + timeOffset);
      osc.stop(now + timeOffset + 0.06);
    }
  } catch (err) {
    console.error('Audio synthesizer error:', err);
  }
}

// Pendulum Physics Drawing Transform & Update Helpers
function applySwingTransform(angle) {
  if (!swingBody) return;
  // Disable transition inline to avoid input lag/fighting the physics loop
  swingBody.style.transition = 'none';

  if (isDragging) {
    // Dangling stretch scale (applied strictly to the body, head stays normal)
    swingBody.style.transform = `rotate(${angle}deg) scaleX(0.85) scaleY(1.3)`;
  } else {
    // Normal scale during decay/wobble
    swingBody.style.transform = `rotate(${angle}deg)`;
  }
}

function updatePendulumSwing() {
  if (!isDragging && Math.abs(swingAngle) < 0.05 && Math.abs(swingVelocity) < 0.05) {
    // Restore default state
    swingAngle = 0;
    swingVelocity = 0;
    if (swingBody) {
      swingBody.style.transform = '';
      swingBody.style.transition = ''; // Restore CSS transitions
    }
    swingAnimationFrame = null;
    return;
  }

  const currentWindowX = window.screenX;
  
  // Calculate horizontal velocity (only if dragging)
  let vx = 0;
  if (isDragging) {
    vx = currentWindowX - lastWindowX;
  }
  lastWindowX = currentWindowX;

  // Physics params
  const gravity = 0.08;  // Restoring force pulling back to vertical center (more floaty)
  const damping = 0.04;  // Damping friction to decay oscillation (longer swings)
  const inertia = 0.90;  // Factor for inertia sway based on drag speed (higher responsiveness)

  // Acceleration is force (inertia) - restoring force (gravity * angle)
  const force = -vx * inertia;
  const acceleration = force - (gravity * swingAngle);

  // Tick physics
  swingVelocity += acceleration;
  swingVelocity *= (1 - damping);
  swingAngle += swingVelocity;

  // Prevent wrapping or overly extreme rotation
  const maxAngle = 75;
  if (swingAngle > maxAngle) {
    swingAngle = maxAngle;
    swingVelocity = 0;
  } else if (swingAngle < -maxAngle) {
    swingAngle = -maxAngle;
    swingVelocity = 0;
  }

  // React to fast horizontal movements with instant giggling
  if (isDragging && Math.abs(vx) > 15) {
    const now = Date.now();
    if (now - lastFastGiggleTime > 600) {
      lastFastGiggleTime = now;
      playGiggleSound();
      createFloatingHeart();
      
      const highGigglePhrases = [
        "Aaaah, too fast! Hehe! 🐾",
        "Wheee! Faster! 😸",
        "Spinning! Giggle~ 🌀",
        "Ahaha, tickles! (=^･ω･^=)",
        "Whoa! Hehehe! 🐾"
      ];
      const name = settings.catName || 'Catto';
      const randPhrase = highGigglePhrases[Math.floor(Math.random() * highGigglePhrases.length)];
      showSpeechBubble(name, randPhrase);
    }
  }

  applySwingTransform(swingAngle);

  swingAnimationFrame = requestAnimationFrame(updatePendulumSwing);
}

// Window Dragging Logic (Coordinates with Main using absolute screen positions)
catContainer.addEventListener('mousedown', (e) => {
  if (e.button === 0) { // Left click
    isDragging = true;
    e.preventDefault();
    initAudio(); // Resume AudioContext if suspended by browser security
    catApp.classList.add('state-lifting');
    
    // Reset eye rotation to center
    if (pupilLeft && pupilRight) {
      pupilLeft.style.transform = '';
      pupilRight.style.transform = '';
    }

    ipcRenderer.send('drag-start', {
      screenX: e.screenX,
      screenY: e.screenY
    });

    // Play giggle sound immediately
    playGiggleSound();

    // Show giggle phrase immediately
    const name = settings.catName || 'Catto';
    const randomPhrase = GIGGLE_PHRASES[Math.floor(Math.random() * GIGGLE_PHRASES.length)];
    showSpeechBubble(name, randomPhrase);

    // Setup periodic giggles while dragging
    if (giggleInterval) clearInterval(giggleInterval);
    giggleInterval = setInterval(() => {
      if (isDragging) {
        playGiggleSound();
        const randPhrase = GIGGLE_PHRASES[Math.floor(Math.random() * GIGGLE_PHRASES.length)];
        showSpeechBubble(name, randPhrase);
      }
    }, 2500);

    // Initialize pendulum tracking
    lastWindowX = window.screenX;
    if (!swingAnimationFrame) {
      swingAnimationFrame = requestAnimationFrame(updatePendulumSwing);
    }
  }
});

window.addEventListener('mouseup', () => {
  if (isDragging) {
    isDragging = false;
    catApp.classList.remove('state-lifting');
    ipcRenderer.send('drag-stop');
    
    if (giggleInterval) {
      clearInterval(giggleInterval);
      giggleInterval = null;
    }

    // Show a cute grounding bubble
    const name = settings.catName || 'Catto';
    showSpeechBubble(name, "Phew! Grounded! 🐾", null, null, 1500);

    // Buffer-less recheck of mouse hover focus to prevent getting stuck in click-through
    setTimeout(updateIgnoreMouseEvents, 50);
  }
});

// Capture case when window loses focus during drag (prevents getting stuck in drag state)
window.addEventListener('blur', () => {
  if (isDragging) {
    isDragging = false;
    catApp.classList.remove('state-lifting');
    ipcRenderer.send('drag-stop');

    if (giggleInterval) {
      clearInterval(giggleInterval);
      giggleInterval = null;
    }

    const name = settings.catName || 'Catto';
    showSpeechBubble(name, "Phew! Grounded! 🐾", null, null, 1500);

    setTimeout(updateIgnoreMouseEvents, 50);
  }
});

const nameModal = document.getElementById('name-modal');
const interactiveElements = [catContainer, speechBubble, pinnedNote, nameModal];

function updateIgnoreMouseEvents() {
  if (isDragging) return; // Never ignore mouse events while dragging
  if (!settings.nameChosen) {
    ipcRenderer.send('set-ignore-mouse-events', false);
    return;
  }
  const isHovered = interactiveElements.some(el => {
    return el && !el.classList.contains('hidden') && el.matches(':hover');
  });
  ipcRenderer.send('set-ignore-mouse-events', !isHovered, { forward: true });
}

interactiveElements.forEach(el => {
  if (el) {
    el.addEventListener('mouseenter', () => {
      ipcRenderer.send('set-ignore-mouse-events', false);
    });
    el.addEventListener('mouseleave', () => {
      if (isDragging) return; // Prevent disabling window focus mid-drag
      // Small buffer to smooth cursor transition between elements
      setTimeout(updateIgnoreMouseEvents, 80);
    });
  }
});

// Speech bubble helpers
function showSpeechBubble(title, text, actionText = null, actionCb = null, autoHideMs = null) {
  bubbleTitle.innerText = title;
  bubbleText.innerText = text;
  speechBubble.classList.remove('hidden');
  
  if (actionText && actionCb) {
    bubbleActionBtn.innerText = actionText;
    bubbleActionContainer.classList.remove('hidden');
    // Rebind click listener
    bubbleActionBtn.onclick = () => {
      actionCb();
      hideSpeechBubble();
    };
  } else {
    bubbleActionContainer.classList.add('hidden');
  }

  if (speechBubbleTimer) {
    clearTimeout(speechBubbleTimer);
  }

  if (autoHideMs) {
    speechBubbleTimer = setTimeout(() => {
      hideSpeechBubble();
    }, autoHideMs);
  }
}

function hideSpeechBubble() {
  speechBubble.classList.add('hidden');
  if (speechBubbleTimer) {
    clearTimeout(speechBubbleTimer);
  }
  
  // If we were in alert/stretching state triggered by a notification, reset back to normal
  if (currentAppState === 'alert' || currentAppState === 'stretching') {
    setCatState('idle');
  }
}

bubbleCloseBtn.addEventListener('click', () => {
  hideSpeechBubble();
});

// Set Cat Character Animation & Logic States
function setCatState(state) {
  currentAppState = state;
  ipcRenderer.send('set-anim-state', state);

  // Clear previous state classes
  catApp.className = catApp.className.split(' ').filter(c => !c.startsWith('state-')).join(' ');
  // Add new state class
  catApp.classList.add(`state-${state}`);
}

// --- IPC IPC Listeners ---

// Listen for Movement State changes from main.js
ipcRenderer.on('movement-state', (event, { state, direction }) => {
  // Ignore movement updates if overridden by high-priority states
  const priorityStates = ['sleeping', 'sleeping-basket', 'stretching', 'typing', 'alert', 'patting'];
  if (priorityStates.includes(currentAppState)) return;

  // Set direction class
  if (direction !== currentDirection) {
    currentDirection = direction;
    catApp.classList.remove('dir-left', 'dir-right');
    catApp.classList.add(`dir-${direction}`);
  }

  // Set walk/idle class
  if (state !== currentAppState) {
    setCatState(state);
  }
});

// Listen for Global Settings synchronization
ipcRenderer.on('settings-changed', (event, newSettings) => {
  const oldSkin = settings.skin;
  settings = newSettings;
  cachedContainerRect = null; // Invalidate cached container rect on settings scale change

  // Hide name modal if name was set externally
  if (settings.nameChosen && nameModal) {
    nameModal.classList.add('hidden');
  }

  // Apply Skin class change
  if (oldSkin !== settings.skin) {
    catApp.classList.remove(`skin-${oldSkin}`);
    catApp.classList.add(`skin-${settings.skin}`);
  }

  // Apply visual scaling to the container (upscale Batman/Batwoman by 20% to look imposing)
  if (catApp) {
    let scaleFactor = settings.scale || 1.0;
    if (settings.skin === 'batcat' || settings.skin === 'batwoman') {
      scaleFactor *= 1.20;
    }
    catApp.style.transform = `translateX(-50%) scale(${scaleFactor})`;
  }

  // Update Name Tag
  if (nameTag) {
    nameTag.innerHTML = `🐾 <span>${settings.catName || 'Catto'}</span> 🐾`;
  }

  // Update Pinned Note visibility
  if (settings.pinnedNote && settings.pinnedNote.trim() !== '') {
    pinnedNoteText.innerText = settings.pinnedNote;
    pinnedNote.classList.remove('hidden');
  } else {
    pinnedNote.classList.add('hidden');
  }
});

// React to global keypresses (typing reaction)
ipcRenderer.on('typing-start', () => {
  const ignoreStates = ['sleeping', 'sleeping-basket', 'stretching', 'focusing', 'alert', 'patting', 'playing-yarn'];
  if (ignoreStates.includes(currentAppState)) return;

  setCatState('typing');
});

ipcRenderer.on('typing-stop', () => {
  if (currentAppState === 'typing') {
    setCatState('idle');
  }
});

// Force play audio meow
ipcRenderer.on('play-meow', () => {
  playMeowSound();
});

// Listen for System Notification events (e.g. Alarms)
ipcRenderer.on('notification', (event, { title, message, type }) => {
  initAudio();
  
  if (type === 'waiting') {
    setCatState('alert'); // Shake/dizzy alert
    playAlarmSound(); // Cozy alarm chime
    
    // Setup action button to open Control Center
    showSpeechBubble(title, message, 'Open Dashboard', () => {
      ipcRenderer.send('open-controls');
    });
  } else if (type === 'sleeping') {
    showSpeechBubble(title, message, 'Wake Up ⏰', () => {
      ipcRenderer.send('trigger-wakeup');
    });
  } else {
    setCatState('idle');
    hideSpeechBubble();
  }
});

// Listen for Pomodoro progress ticks
ipcRenderer.on('pomodoro-tick', (event, { state, timeRemainingStr, percent, isPaused }) => {
  if (state === 'focus') {
    setCatState('focusing');
    pomodoroRingContainer.classList.remove('hidden');
    
    // Set circle stroke-dasharray based on percentage remaining
    // Stroke dash length for radius 15.9155 is exactly 100
    pomodoroProgressPath.setAttribute('stroke', isPaused ? '#ffb300' : '#ff5252'); // Orange if paused, Red if active
    pomodoroProgressPath.setAttribute('stroke-dasharray', `${percent}, 100`);
    
    // Display focus countdown
    if (!speechBubble.classList.contains('hidden') && bubbleTitle.innerText.includes('Focus')) {
      bubbleText.innerText = isPaused ? `${timeRemainingStr} (Paused) 🍅` : `${timeRemainingStr} remaining. Keep it up! 🍅`;
    }
  } 
  else if (state === 'break') {
    setCatState('sleeping');
    pomodoroRingContainer.classList.remove('hidden');
    
    pomodoroProgressPath.setAttribute('stroke', isPaused ? '#ffb300' : '#4db6ac'); // Orange if paused, Green if active
    pomodoroProgressPath.setAttribute('stroke-dasharray', `${percent}, 100`);
    
    if (!speechBubble.classList.contains('hidden') && bubbleTitle.innerText.includes('Break')) {
      bubbleText.innerText = isPaused ? `${timeRemainingStr} (Paused) 💤` : `${timeRemainingStr} left. Sleep time... 💤`;
    }
  } 
  else {
    // Idle
    pomodoroRingContainer.classList.add('hidden');
    if (currentAppState === 'focusing' || currentAppState === 'sleeping') {
      setCatState('idle');
      hideSpeechBubble();
    }
  }
});

// Listen for Stretch reminders
ipcRenderer.on('stretch-reminder', () => {
  setCatState('stretching');
  playAlarmSound();
  showSpeechBubble('Stretch Reminder', 'Time to take a quick stretch break! 🐾', 'Done Stretching', () => {
    setCatState('idle');
  });
});

// Listen for Attention Craving triggers
const ATTENTION_MESSAGES = [
  "Hey! Pay attention to me! 🐾",
  "Pet me please! (=TωT=)",
  "I'm lonely... Rub my belly! ❤️",
  "Can we play? Nyaaa~ 🐾",
  "Hello? Anyone there? (=^･ω･^=)",
  "Don't ignore me! 🐾"
];
let attentionResetTimeout = null;

ipcRenderer.on('crave-attention', () => {
  // Ignore if already in a high-priority state
  const ignoreStates = ['sleeping', 'sleeping-basket', 'stretching', 'focusing', 'alert', 'patting', 'rolling', 'playing-yarn'];
  if (ignoreStates.includes(currentAppState)) return;

  setCatState('alert'); // Shake alert
  playMeowSound(); // Play cute meow

  const randomMsg = ATTENTION_MESSAGES[Math.floor(Math.random() * ATTENTION_MESSAGES.length)];
  const name = settings.catName || 'Catto';

  showSpeechBubble(name, randomMsg, null, null, 8000);

  if (attentionResetTimeout) clearTimeout(attentionResetTimeout);
  
  // Reset Catto to idle after 8 seconds of no petting/interaction
  attentionResetTimeout = setTimeout(() => {
    if (currentAppState === 'alert') {
      setCatState('idle');
      hideSpeechBubble();
    }
  }, 8000);
});

// Right click to show pet menu / open control panel
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  // Open control panel on double click or right click on cat
  ipcRenderer.send('open-controls');
});

// Initial Setup
if (catApp) {
  let scaleFactor = settings.scale || 1.0;
  if (settings.skin === 'batcat' || settings.skin === 'batwoman') {
    scaleFactor *= 1.20;
  }
  catApp.style.transform = `translateX(-50%) scale(${scaleFactor})`;
  if (settings.skin) {
    // Clear all existing skin- classes to prevent duplicates and apply the saved one
    catApp.className = catApp.className.split(' ').filter(c => !c.startsWith('skin-')).join(' ');
    catApp.classList.add(`skin-${settings.skin}`);
  }
}
if (nameTag) {
  nameTag.innerHTML = `🐾 <span>${settings.catName || 'Catto'}</span> 🐾`;
}
if (settings.pinnedNote && settings.pinnedNote.trim() !== '') {
  pinnedNoteText.innerText = settings.pinnedNote;
  pinnedNote.classList.remove('hidden');
}

// Naming Flow Setup
const nameModalInput = document.getElementById('name-modal-input');
const nameModalSubmit = document.getElementById('name-modal-submit');

function submitCatName() {
  const newName = nameModalInput.value.trim();
  const nameToSave = newName || 'Catto';
  
  settings.catName = nameToSave;
  settings.nameChosen = true;
  
  // Sync to main and save on disk
  ipcRenderer.send('update-settings', settings);
  
  // Hide modal
  nameModal.classList.add('hidden');
  
  // Reveal Catto container once adopted
  if (catContainer) {
    catContainer.classList.remove('hidden');
  }
  
  // Update name tag locally
  if (nameTag) {
    nameTag.innerHTML = `🐾 <span>${nameToSave}</span> 🐾`;
  }
  
  // Play cute synth meow
  playMeowSound();
  
  // Show cute hello bubble
  showSpeechBubble(nameToSave, `Nyaaa! Thank you for the name! Hello, I am 🐾 ${nameToSave} 🐾! Glad to meet you!`, null, null, 4000);
  
  // Reset mouse click through state
  updateIgnoreMouseEvents();
}

if (!settings.nameChosen) {
  nameModal.classList.remove('hidden');
  // Hide Catto container initially so only the naming panel is visible
  if (catContainer) {
    catContainer.classList.add('hidden');
  }
  ipcRenderer.send('set-ignore-mouse-events', false);
  
  nameModalSubmit.addEventListener('click', submitCatName);
  nameModalInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      submitCatName();
    }
  });
} else {
  // Trigger initial set-ignore-mouse-events to click through empty space
  ipcRenderer.send('set-ignore-mouse-events', true, { forward: true });
}

// --- EYE ROTATION TRACKING ---
const pupilLeft = document.querySelector('.pupil-left');
const pupilRight = document.querySelector('.pupil-right');

ipcRenderer.on('cursor-pos', (event, { x, y }) => {
  if (!pupilLeft || !pupilRight) return;

  // If the cat is in a non-interactive state, reset pupils
  const noRotateStates = ['sleeping', 'sleeping-basket', 'alert', 'stretching', 'patting', 'playing-yarn'];
  if (noRotateStates.includes(currentAppState)) {
    pupilLeft.style.transform = '';
    pupilRight.style.transform = '';
    return;
  }

  const scale = settings.scale || 1.0;

  // Calculate eye center screen coordinates (X: ~88px, Y: ~123px relative to 180x220 container)
  const eyesCenterX = window.screenX + (88 * scale);
  const eyesCenterY = window.screenY + (123 * scale);

  const dx = x - eyesCenterX;
  const dy = y - eyesCenterY;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;

  // Max pupil offset in SVG viewport units
  const maxShift = 0.8;
  const maxDist = 300; // pixels
  const scaleFactor = Math.min(dist / maxDist, 1.0);

  let shiftX = (dx / dist) * maxShift * scaleFactor;
  let shiftY = (dy / dist) * maxShift * scaleFactor;

  // Invert horizontal translation if flipped
  if (currentDirection === 'left') {
    shiftX = -shiftX;
  }

  pupilLeft.style.transform = `translate(${shiftX}px, ${shiftY}px)`;
  pupilRight.style.transform = `translate(${shiftX}px, ${shiftY}px)`;
});

// --- PATTING & BELLY RUB GESTURE DETECTION ---
let patHistory = [];
let rubHistory = [];
let isPatting = false;
let isRolling = false;
let patTimeout = null;
let rollTimeout = null;
let previousStateBeforeGesture = 'idle';

catContainer.addEventListener('mouseenter', () => {
  cachedContainerRect = catContainer.getBoundingClientRect();
});

catContainer.addEventListener('mousemove', (e) => {
  if (isDragging) return; // Do not rub/pat while lifting/dragging

  const disableGestures = ['sleeping', 'sleeping-basket', 'playing-yarn'];
  if (disableGestures.includes(currentAppState)) {
    patHistory = [];
    rubHistory = [];
    return;
  }

  if (!cachedContainerRect) {
    cachedContainerRect = catContainer.getBoundingClientRect();
  }

  const rect = cachedContainerRect;
  const relativeX = e.clientX - rect.left;
  const relativeY = e.clientY - rect.top;

  const pctX = (relativeX / rect.width) * 100;
  const pctY = (relativeY / rect.height) * 100;

  // Catto's head box: horizontally 20%-80% (centered), vertically 15%-60% (upper body)
  const isOverHead = (pctX >= 20 && pctX <= 80 && pctY >= 15 && pctY <= 60);

  // Catto's belly box: horizontally 20%-80% (centered), vertically 60%-95% (lower body)
  const isOverBelly = (pctX >= 20 && pctX <= 80 && pctY >= 60 && pctY <= 95);

  const now = Date.now();

  if (isOverHead) {
    rubHistory = []; // Reset rub history if in head zone
    const y = e.clientY;

    patHistory.push({ y, time: now });
    // Keep a sliding window of the last 800ms of Y movements
    patHistory = patHistory.filter(p => now - p.time < 800);

    if (patHistory.length > 5) {
      let directionChanges = 0;
      let lastDir = 0;
      let totalYTravel = 0;

      for (let i = 1; i < patHistory.length; i++) {
        const dy = patHistory[i].y - patHistory[i-1].y;
        totalYTravel += Math.abs(dy);

        if (Math.abs(dy) > 1.5) { // Minimum threshold to count movement
          const dir = Math.sign(dy);
          if (lastDir !== 0 && dir !== lastDir) {
            directionChanges++;
          }
          lastDir = dir;
        }
      }

      // Trigger patting if moving up and down rapidly (3 crossings, 25px distance within head box)
      if (directionChanges >= 3 && totalYTravel > 25) {
        triggerPatting();
      }
    }
  } else if (isOverBelly) {
    patHistory = []; // Reset pat history if in belly zone
    const x = e.clientX;

    rubHistory.push({ x, time: now });
    // Keep a sliding window of the last 800ms of X movements
    rubHistory = rubHistory.filter(r => now - r.time < 800);

    if (rubHistory.length > 5) {
      let directionChanges = 0;
      let lastDir = 0;
      let totalXTravel = 0;

      for (let i = 1; i < rubHistory.length; i++) {
        const dx = rubHistory[i].x - rubHistory[i-1].x;
        totalXTravel += Math.abs(dx);

        if (Math.abs(dx) > 1.5) { // Minimum threshold to count movement
          const dir = Math.sign(dx);
          if (lastDir !== 0 && dir !== lastDir) {
            directionChanges++;
          }
          lastDir = dir;
        }
      }

      // Trigger rolling if moving left and right rapidly (3 crossings, 25px distance within belly box)
      if (directionChanges >= 3 && totalXTravel > 25) {
        triggerBellyRub();
      }
    }
  } else {
    patHistory = [];
    rubHistory = [];
  }
});

function triggerPatting() {
  if (isRolling) return; // Don't interrupt if rolling
  if (isPatting) {
    if (patTimeout) clearTimeout(patTimeout);
  } else {
    isPatting = true;
    previousStateBeforeGesture = currentAppState;
    setCatState('patting');
    playPurrSound();
    showSpeechBubble(settings.catName || 'Catto', 'Purrrrrr... ❤️', null, null, 2500);
  }

  createFloatingHeart();

  // Reset to previous state after 1.2 seconds of no patting gestures
  patTimeout = setTimeout(() => {
    isPatting = false;
    patHistory = [];
    if (currentAppState === 'patting') {
      setCatState(previousStateBeforeGesture !== 'patting' ? previousStateBeforeGesture : 'idle');
      hideSpeechBubble();
    }
  }, 1200);
}

function triggerBellyRub() {
  if (isRolling) return; // Don't rub if already rolling

  isRolling = true;
  previousStateBeforeGesture = currentAppState;
  setCatState('rolling');
  playMeowSound(); // Play cute meow chirp
  showSpeechBubble(settings.catName || 'Catto', 'Nyaaaa~ Belly rub! 🐾', null, null, 1200);

  // Spawn visual hearts
  createFloatingHeart();
  setTimeout(createFloatingHeart, 150);
  setTimeout(createFloatingHeart, 300);

  // Reset to previous state after 1.2 seconds of roll animation
  if (rollTimeout) clearTimeout(rollTimeout);
  rollTimeout = setTimeout(() => {
    isRolling = false;
    rubHistory = [];
    if (currentAppState === 'rolling') {
      setCatState(previousStateBeforeGesture !== 'rolling' ? previousStateBeforeGesture : 'idle');
      hideSpeechBubble();
    }
  }, 1200);
}

function createFloatingHeart() {
  const existing = catContainer.querySelectorAll('.floating-heart');
  if (existing.length >= 6) return; // Limit total active hearts

  const heart = document.createElement('div');
  heart.className = 'floating-heart';
  heart.innerText = '❤️';

  // Spawn near head width range (35% to 65%)
  const leftPercent = 35 + Math.random() * 30;
  heart.style.left = `${leftPercent}%`;

  // Spawn near head height (70px to 90px from bottom of container)
  const startBottom = 70 + Math.random() * 20;
  heart.style.bottom = `${startBottom}px`;

  // Random size between 12px and 20px
  const size = 12 + Math.random() * 8;
  heart.style.fontSize = `${size}px`;

  catContainer.appendChild(heart);

  // Remove from DOM after keyframe animation completes
  setTimeout(() => {
    heart.remove();
  }, 1000);
}

// Expose Catto DevTools Console API
window.catto = {
  sleepInBasket: () => {
    ipcRenderer.send('trigger-basket-sleep');
  },
  wakeUp: () => {
    ipcRenderer.send('trigger-wakeup');
  }
};

console.log('Catto renderer loaded.');
