import {
  requestGoogleAIAnswers,
  requestServerAnswers,
  testGoogleAIConnection,
  testServerConnection,
  validateGoogleApiKey,
  validateHttpsUrl
} from './ai.js';
import { fileToResizedDataUrl, recognizePhotos } from './ocr.js';
import { AudioZadaniaPlayer } from './player.js';

const SETTINGS_KEY = 'audiozadania_settings_v1';
const SESSION_KEY = 'audiozadania_session_v1';

const defaultSettings = {
  aiMode: 'google',
  serverUrl: '',
  serverToken: '',
  googleKey: '',
  googleModel: 'gemini-2.5-flash',
  googleVision: true,
  speed: 1.0,
  volume: 1.0,
  gainPercent: 100,
  ttsEngine: 'browser',
  voiceURI: '',
  keepAwake: true
};

const els = {
  installBanner: document.getElementById('installBanner'),
  dismissInstallBtn: document.getElementById('dismissInstallBtn'),
  statusCard: document.getElementById('statusCard'),
  statusText: document.getElementById('statusText'),
  progressTrack: document.getElementById('progressTrack'),
  progressFill: document.getElementById('progressFill'),
  btnPhotoAi: document.getElementById('btnPhotoAi'),
  btnPhotoRead: document.getElementById('btnPhotoRead'),
  photoInput: document.getElementById('photoInput'),
  ownText: document.getElementById('ownText'),
  btnPrepareText: document.getElementById('btnPrepareText'),
  btnPrev: document.getElementById('btnPrev'),
  btnToggle: document.getElementById('btnToggle'),
  btnNext: document.getElementById('btnNext'),
  btnStop: document.getElementById('btnStop'),
  volumeSlider: document.getElementById('volumeSlider'),
  volumeVal: document.getElementById('volumeVal'),
  speedSlider: document.getElementById('speedSlider'),
  speedVal: document.getElementById('speedVal'),
  gainSlider: document.getElementById('gainSlider'),
  gainVal: document.getElementById('gainVal'),
  ttsEngineSelect: document.getElementById('ttsEngineSelect'),
  browserVoiceGroup: document.getElementById('browserVoiceGroup'),
  voiceSelect: document.getElementById('voiceSelect'),
  wakeLockToggle: document.getElementById('wakeLockToggle'),
  btnAiSettings: document.getElementById('btnAiSettings'),
  btnImportFile: document.getElementById('btnImportFile'),
  configFileInput: document.getElementById('configFileInput'),
  connectionSummary: document.getElementById('connectionSummary'),
  taskList: document.getElementById('taskList'),
  btnClear: document.getElementById('btnClear'),
  settingsDialog: document.getElementById('settingsDialog'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  settingsForm: document.getElementById('settingsForm'),
  aiModeSelect: document.getElementById('aiModeSelect'),
  serverFields: document.getElementById('serverFields'),
  serverUrlInput: document.getElementById('serverUrlInput'),
  serverTokenInput: document.getElementById('serverTokenInput'),
  googleFields: document.getElementById('googleFields'),
  googleKeyInput: document.getElementById('googleKeyInput'),
  googleModelSelect: document.getElementById('googleModelSelect'),
  googleVisionToggle: document.getElementById('googleVisionToggle'),
  settingsTestStatus: document.getElementById('settingsTestStatus'),
  btnTestConnection: document.getElementById('btnTestConnection'),
  toast: document.getElementById('toast')
};

let settings = loadSettings();
let sessionItems = loadSession();
let busyAbort = null;
let photoAiRequested = true;
let toastTimer = null;

const player = new AudioZadaniaPlayer({
  onStateChange: (state) => {
    setStatus(state.message, false);
    renderTaskList(state.index, state.playing);
  },
  onError: (msg) => {
    setStatus(`Błąd: ${msg}`, true);
    showToast(msg);
  },
  onNotice: (msg) => showToast(msg)
});

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const merged = { ...defaultSettings, ...saved };
    if (merged.aiMode !== 'server' && merged.aiMode !== 'google') {
      merged.aiMode = 'google';
    }
    return merged;
  } catch {
    return { ...defaultSettings };
  }
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  syncPlayerOptions();
  renderConnectionSummary();
}

function loadSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function saveSession(items) {
  sessionItems = items;
  localStorage.setItem(SESSION_KEY, JSON.stringify(items));
}

function syncPlayerOptions() {
  player.setOptions({
    speed: settings.speed,
    volume: settings.volume,
    gainPercent: settings.gainPercent,
    engine: settings.ttsEngine,
    voiceURI: settings.voiceURI,
    keepAwake: settings.keepAwake,
    ttsConfig: {
      url: settings.serverUrl,
      token: settings.serverToken
    }
  });
}

function setStatus(text, isError = false, progress = null) {
  els.statusText.textContent = text;
  els.statusCard.classList.toggle('error', Boolean(isError));
  if (typeof progress === 'number') {
    els.progressTrack.classList.remove('hidden');
    els.progressFill.style.width = `${Math.max(0, Math.min(100, Math.round(progress * 100)))}%`;
  } else {
    els.progressTrack.classList.add('hidden');
    els.progressFill.style.width = '0%';
  }
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('visible'), 3400);
}

function setBusy(isBusy) {
  els.btnPhotoAi.disabled = isBusy;
  els.btnPhotoRead.disabled = isBusy;
  els.btnPrepareText.disabled = isBusy;
}

function renderTaskList(activeIndex = player.index, isPlaying = player.playing) {
  if (!sessionItems.length) {
    els.taskList.innerHTML = '<div class="empty-preview">Gotowe treści pojawią się tutaj.</div>';
    return;
  }
  els.taskList.innerHTML = '';
  sessionItems.forEach((item, idx) => {
    const card = document.createElement('article');
    card.className = `task-item${idx === activeIndex ? ' active' : ''}`;
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');

    const header = document.createElement('div');
    header.className = 'task-item-header';

    const title = document.createElement('div');
    title.className = 'task-item-title';
    title.textContent = item.title;

    const badge = document.createElement('span');
    badge.className = 'task-item-badge';
    badge.textContent = idx === activeIndex && isPlaying ? 'Odtwarzane' : `#${idx + 1}`;

    header.append(title, badge);

    const body = document.createElement('div');
    body.className = 'task-item-body';
    body.textContent = item.text;

    card.append(header, body);
    const jump = () => player.playAt(idx);
    card.addEventListener('click', jump);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        jump();
      }
    });
    els.taskList.appendChild(card);
  });
}

function renderConnectionSummary() {
  if (settings.aiMode === 'google') {
    els.connectionSummary.textContent = settings.googleKey
      ? `Tryb: bezpośrednio Google AI (${settings.googleModel}).`
      : 'Tryb: Google AI (Gemini) — brak zapisanego klucza AIza...';
  } else {
    els.connectionSummary.textContent = settings.serverUrl && settings.serverToken
      ? `Tryb: serwer AudioZadania (${settings.serverUrl}).`
      : 'Tryb: serwer AudioZadania — brak zapisanego adresu lub tokenu.';
  }
}

function populateVoices() {
  if (!('speechSynthesis' in window)) {
    els.voiceSelect.innerHTML = '<option value="">Brak obsługi głosów w przeglądarce</option>';
    return;
  }
  const voices = window.speechSynthesis.getVoices() || [];
  const polish = voices.filter((v) => v.lang?.toLowerCase().startsWith('pl'));
  const list = polish.length ? polish : voices;

  els.voiceSelect.innerHTML = '';
  if (!list.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Domyślny polski głos systemu';
    els.voiceSelect.appendChild(opt);
    return;
  }
  list.forEach((voice) => {
    const opt = document.createElement('option');
    opt.value = voice.voiceURI;
    opt.textContent = `${voice.name} (${voice.lang})${voice.localService ? ' · offline' : ''}`;
    if (voice.voiceURI === settings.voiceURI) opt.selected = true;
    els.voiceSelect.appendChild(opt);
  });
  if (!settings.voiceURI && list[0]) {
    settings.voiceURI = list[0].voiceURI;
    syncPlayerOptions();
  }
}

function applySettingsToControls() {
  els.volumeSlider.value = Math.round(settings.volume * 100);
  els.volumeVal.textContent = `${Math.round(settings.volume * 100)}%`;

  els.speedSlider.value = Math.round(settings.speed * 100);
  els.speedVal.textContent = `${settings.speed.toFixed(2)}×`;

  els.gainSlider.value = settings.gainPercent;
  els.gainVal.textContent = `${settings.gainPercent}%`;

  els.ttsEngineSelect.value = settings.ttsEngine;
  els.browserVoiceGroup.classList.toggle('hidden', settings.ttsEngine !== 'browser');
  els.wakeLockToggle.checked = settings.keepAwake;
  renderConnectionSummary();
}

function openSettingsDialog() {
  els.aiModeSelect.value = settings.aiMode;
  els.serverUrlInput.value = settings.serverUrl;
  els.serverTokenInput.value = settings.serverToken;
  els.googleKeyInput.value = settings.googleKey;
  els.googleModelSelect.value = settings.googleModel;
  els.googleVisionToggle.checked = settings.googleVision;
  els.settingsTestStatus.textContent = '';
  syncModalModeFields();
  els.settingsDialog.showModal();
}

function syncModalModeFields() {
  const isGoogle = els.aiModeSelect.value === 'google';
  els.serverFields.classList.toggle('hidden', isGoogle);
  els.googleFields.classList.toggle('hidden', !isGoogle);
}

function canUseAi() {
  if (settings.aiMode === 'google') {
    return Boolean(settings.googleKey && settings.googleKey.startsWith('AIza'));
  }
  return Boolean(settings.serverUrl && settings.serverToken);
}

function handlePairingFromUrl() {
  try {
    const hash = window.location.hash || '';
    if (hash.startsWith('#pair=')) {
      const encoded = hash.slice(6);
      const json = decodeURIComponent(escape(atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))));
      const data = JSON.parse(json);
      if (data?.url && data?.token) {
        settings.aiMode = 'server';
        settings.serverUrl = validateHttpsUrl(data.url);
        settings.serverToken = String(data.token).trim();
        saveSettings();
        history.replaceState(null, '', window.location.pathname + window.location.search);
        showToast('Połączono z serwerem AudioZadania!');
      }
    } else if (window.location.protocol === 'https:' && !settings.serverUrl && window.location.hostname.endsWith('.trycloudflare.com')) {
      settings.aiMode = 'server';
      settings.serverUrl = window.location.origin;
      saveSettings();
    }
  } catch {
    // Ignore malformed pairing hash.
  }
}

function checkIosInstallBanner() {
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isStandalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  const dismissed = localStorage.getItem('audiozadania_install_dismissed') === '1';
  if (isIos && !isStandalone && !dismissed) {
    els.installBanner.classList.remove('hidden');
  }
}

async function prepareOwnText() {
  if (busyAbort) {
    showToast('Trwa przygotowanie. Poczekaj lub je anuluj.');
    return;
  }
  const value = els.ownText.value.trim();
  if (!value) {
    showToast('Najpierw wklej tekst.');
    return;
  }
  if (value.length > 40000) {
    showToast('Maksymalnie 40 000 znaków na sesję.');
    return;
  }
  player.stop(false);
  const items = [{ title: 'Tekst własny', text: value }];
  saveSession(items);
  player.setQueue(items, 0);
  player.playReadyBeep();
  setStatus('Gotowe. Naciśnij odtwarzanie.');
  renderTaskList(0, false);
}

async function handleSelectedPhotos(filesList) {
  const files = Array.from(filesList || []);
  if (!files.length) return;
  if (files.length > 10) {
    showToast('Wybierz maksymalnie 10 zdjęć.');
    return;
  }

  player.stop(false);
  busyAbort = new AbortController();
  setBusy(true);

  try {
    let items;
    if (photoAiRequested && settings.aiMode === 'google' && settings.googleVision) {
      setStatus('Przygotowywanie zdjęć dla Gemini Vision…', false, 0.15);
      const images = [];
      for (let i = 0; i < files.length; i++) {
        if (busyAbort.signal.aborted) throw new Error('Anulowano.');
        setStatus(`Skalowanie zdjęcia ${i + 1} z ${files.length}…`, false, (i + 1) / (files.length + 1));
        images.push(await fileToResizedDataUrl(files[i]));
      }
      setStatus('Przygotowywanie odpowiedzi Google AI (Vision)…', false, 0.75);
      const tasks = await requestGoogleAIAnswers({
        apiKey: settings.googleKey,
        model: settings.googleModel,
        imagesBase64: images,
        signal: busyAbort.signal
      });
      items = tasks.map((t) => ({ title: `Zadanie ${t.number}`, text: t.answer }));
    } else {
      const recognized = await recognizePhotos(files, {
        signal: busyAbort.signal,
        onProgress: (msg, ratio) => setStatus(msg, false, ratio)
      });

      if (!photoAiRequested) {
        items = recognized;
      } else {
        setStatus('Przygotowywanie odpowiedzi AI…', false, 0.85);
        const combined = recognized
          .map((item, idx) => `\n--- Zdjęcie ${idx + 1} ---\n${item.text}\n`)
          .join('');
        const tasks =
          settings.aiMode === 'google'
            ? await requestGoogleAIAnswers({
                apiKey: settings.googleKey,
                model: settings.googleModel,
                text: combined,
                signal: busyAbort.signal
              })
            : await requestServerAnswers({
                url: settings.serverUrl,
                token: settings.serverToken,
                text: combined,
                signal: busyAbort.signal
              });
        items = tasks.map((t) => ({ title: `Zadanie ${t.number}`, text: t.answer }));
      }
    }

    saveSession(items);
    player.setQueue(items, 0);
    player.playReadyBeep();
    setStatus('Gotowe. Naciśnij odtwarzanie.');
    renderTaskList(0, false);
  } catch (err) {
    if (err.name === 'AbortError' || err.message === 'Anulowano.') {
      setStatus('Anulowano przygotowanie.', false);
    } else {
      setStatus(`Błąd: ${err.message || 'Nie udało się przygotować materiału.'}`, true);
      showToast(err.message || 'Błąd przygotowania.');
    }
  } finally {
    busyAbort = null;
    setBusy(false);
    els.photoInput.value = '';
  }
}

function wireEvents() {
  els.dismissInstallBtn.addEventListener('click', () => {
    localStorage.setItem('audiozadania_install_dismissed', '1');
    els.installBanner.classList.add('hidden');
  });

  els.btnPhotoAi.addEventListener('click', () => {
    if (busyAbort) return showToast('Trwa przygotowanie. Poczekaj lub je anuluj.');
    if (!canUseAi()) {
      showToast('Najpierw wpisz klucz Google AI lub skonfiguruj serwer.');
      openSettingsDialog();
      return;
    }
    photoAiRequested = true;
    els.photoInput.click();
  });

  els.btnPhotoRead.addEventListener('click', () => {
    if (busyAbort) return showToast('Trwa przygotowanie. Poczekaj lub je anuluj.');
    photoAiRequested = false;
    els.photoInput.click();
  });

  els.photoInput.addEventListener('change', (e) => handleSelectedPhotos(e.target.files));
  els.btnPrepareText.addEventListener('click', prepareOwnText);

  els.btnPrev.addEventListener('click', () => player.prev());
  els.btnToggle.addEventListener('click', () => player.toggle());
  els.btnNext.addEventListener('click', () => player.next());
  els.btnStop.addEventListener('click', () => {
    if (busyAbort) {
      busyAbort.abort();
      return;
    }
    player.stop(true);
  });

  els.volumeSlider.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    settings.volume = val / 100;
    els.volumeVal.textContent = `${val}%`;
    saveSettings();
  });

  els.speedSlider.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    settings.speed = val / 100;
    els.speedVal.textContent = `${settings.speed.toFixed(2)}×`;
    saveSettings();
  });

  els.gainSlider.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    settings.gainPercent = val;
    els.gainVal.textContent = `${val}%`;
    saveSettings();
  });

  els.ttsEngineSelect.addEventListener('change', (e) => {
    settings.ttsEngine = e.target.value;
    els.browserVoiceGroup.classList.toggle('hidden', settings.ttsEngine !== 'browser');
    saveSettings();
  });

  els.voiceSelect.addEventListener('change', (e) => {
    settings.voiceURI = e.target.value;
    saveSettings();
  });

  els.wakeLockToggle.addEventListener('change', (e) => {
    settings.keepAwake = e.target.checked;
    saveSettings();
  });

  els.btnAiSettings.addEventListener('click', openSettingsDialog);
  els.closeSettingsBtn.addEventListener('click', () => els.settingsDialog.close());
  els.aiModeSelect.addEventListener('change', syncModalModeFields);

  els.btnTestConnection.addEventListener('click', async () => {
    els.settingsTestStatus.textContent = 'Sprawdzanie połączenia…';
    try {
      if (els.aiModeSelect.value === 'google') {
        await testGoogleAIConnection({ apiKey: els.googleKeyInput.value });
        els.settingsTestStatus.textContent = 'Klucz Google AI API działa poprawnie.';
      } else {
        await testServerConnection({
          url: els.serverUrlInput.value,
          token: els.serverTokenInput.value
        });
        els.settingsTestStatus.textContent = 'Serwer AudioZadania odpowiada poprawnie.';
      }
    } catch (err) {
      els.settingsTestStatus.textContent = `Błąd: ${err.message}`;
    }
  });

  els.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      if (els.aiModeSelect.value === 'google') {
        const key = validateGoogleApiKey(els.googleKeyInput.value);
        settings.aiMode = 'google';
        settings.googleKey = key;
        settings.googleModel = els.googleModelSelect.value;
        settings.googleVision = els.googleVisionToggle.checked;
      } else {
        const cleanUrl = validateHttpsUrl(els.serverUrlInput.value);
        const token = els.serverTokenInput.value.trim();
        if (token.length < 32) {
          els.settingsTestStatus.textContent = 'Token serwera powinien mieć co najmniej 32 znaki.';
          return;
        }
        settings.aiMode = 'server';
        settings.serverUrl = cleanUrl;
        settings.serverToken = token;
      }
      saveSettings();
      els.settingsDialog.close();
      showToast('Zapisano ustawienia połączenia AI.');
    } catch (err) {
      els.settingsTestStatus.textContent = err.message;
    }
  });

  els.btnImportFile.addEventListener('click', () => els.configFileInput.click());
  els.configFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    els.configFileInput.value = '';
    if (!file) return;
    try {
      if (file.size > 16384) throw new Error('Plik jest zbyt duży.');
      const data = JSON.parse(await file.text());
      const cleanUrl = validateHttpsUrl(data?.url);
      const token = String(data?.token || '').trim();
      if (!/^[A-Za-z0-9_-]{32,256}$/.test(token)) {
        throw new Error('Niepoprawny token w pliku.');
      }
      settings.aiMode = 'server';
      settings.serverUrl = cleanUrl;
      settings.serverToken = token;
      saveSettings();
      showToast('Zaimportowano połączenie z phone-connection.json.');
    } catch {
      showToast('Niepoprawny plik połączenia. Wybierz phone-connection.json.');
    }
  });

  els.btnClear.addEventListener('click', () => {
    if (!sessionItems.length) {
      showToast('Brak zapisanych treści.');
      return;
    }
    if (!window.confirm('Usunąć ostatnią sesję z urządzenia?')) return;
    player.stop(false);
    saveSession([]);
    player.setQueue([], 0);
    renderTaskList(0, false);
    setStatus('Usunięto zapisany materiał.');
  });

  if ('speechSynthesis' in window) {
    window.speechSynthesis.addEventListener('voiceschanged', populateVoices);
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

handlePairingFromUrl();
applySettingsToControls();
syncPlayerOptions();
populateVoices();
checkIosInstallBanner();
wireEvents();
registerServiceWorker();

if (sessionItems.length) {
  player.setQueue(sessionItems, 0);
  renderTaskList(0, false);
}
