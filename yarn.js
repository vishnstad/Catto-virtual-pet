const { ipcRenderer } = require('electron');

const yarnContainer = document.getElementById('yarn-container');

yarnContainer.addEventListener('mousedown', (e) => {
  if (e.button === 0) { // Left click
    ipcRenderer.send('yarn-drag-start', {
      screenX: e.screenX,
      screenY: e.screenY
    });
  }
});

window.addEventListener('mouseup', () => {
  ipcRenderer.send('yarn-drag-stop');
});

window.addEventListener('blur', () => {
  ipcRenderer.send('yarn-drag-stop');
});

ipcRenderer.on('fade-out', () => {
  yarnContainer.style.opacity = '0';
  yarnContainer.style.transform = 'scale(0.5)';
});
