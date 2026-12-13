export function splitTextParts(input, limit) {
  if (limit < 1) throw new Error('limit');
  const result = [];
  let text = String(input || '').trim();
  while (text.length > 0) {
    let end = Math.min(limit, text.length);
    if (end < text.length) {
      const code = text.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end--;
      const sentenceEnd = Math.max(
        text.lastIndexOf('. ', end),
        text.lastIndexOf('! ', end),
        text.lastIndexOf('? ', end),
        text.lastIndexOf('\n', end)
      );
      if (sentenceEnd > end * 0.45) {
        end = sentenceEnd + 1;
      } else {
        const space = text.lastIndexOf(' ', end);
        if (space > end / 2) end = space;
      }
    }
    if (end <= 0) break;
    const chunk = text.slice(0, end).trim();
    if (chunk) result.push(chunk);
    text = text.slice(end).trim();
  }
  return result;
}

export class AudioZadaniaPlayer {
  constructor({ onStateChange, onError, onNotice }) {
    this.onStateChange = onStateChange;
    this.onError = onError;
    this.onNotice = onNotice;

    this.items = [];
    this.index = 0;
    this.playing = false;
    this.paused = false;

    this.speed = 1.0;
    this.volume = 1.0;
    this.gainPercent = 100;
    this.engine = 'browser';
    this.voiceURI = '';
    this.keepAwake = true;
    this.ttsConfig = { mode: 'server', url: '', token: '', apiKey: '' };

    this._partIndex = 0;
    this._parts = [];
    this._playToken = 0;
    this._audioCache = new Map();
    this._wakeLock = null;

    this._audio = new Audio();
    this._audio.playsInline = true;
    this._audio.preload = 'auto';
    this._audioCtx = null;
    this._gainNode = null;
    this._sourceNode = null;

    this._bindAudioEvents();
    this._setupMediaSession();
  }

  _bindAudioEvents() {
    this._audio.addEventListener('ended', () => {
      if (!this.playing) return;
      this._advancePartOrTask();
    });
    this._audio.addEventListener('error', () => {
      if (!this.playing) return;
      this.onError?.('Błąd odtwarzania pliku audio.');
      this.stop(false);
    });
  }

  _setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => this.play());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => this.prev());
      navigator.mediaSession.setActionHandler('nexttrack', () => this.next());
      navigator.mediaSession.setActionHandler('stop', () => this.stop());
    } catch {
      // Some browsers reject subset of action handlers.
    }
  }

  _updateMediaMetadata() {
    if (!('mediaSession' in navigator)) return;
    const item = this.items[this.index];
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: item ? item.title : 'Audio Zadania',
        artist: 'Audio Zadania',
        album: `${this.index + 1} z ${Math.max(1, this.items.length)}`
      });
      navigator.mediaSession.playbackState = this.playing ? 'playing' : 'paused';
    } catch {
      // Ignore on unsupported platforms.
    }
  }

  _ensureAudioGraph() {
    if (this._audioCtx) {
      if (this._audioCtx.state === 'suspended') {
        this._audioCtx.resume().catch(() => {});
      }
      this._applyGain();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      this._audioCtx = new Ctx();
      this._sourceNode = this._audioCtx.createMediaElementSource(this._audio);
      this._gainNode = this._audioCtx.createGain();
      this._sourceNode.connect(this._gainNode);
      this._gainNode.connect(this._audioCtx.destination);
      this._applyGain();
    } catch {
      this._audioCtx = null;
      this._gainNode = null;
    }
  }

  _applyGain() {
    const vol = Math.max(0, Math.min(1, this.volume));
    const gainMultiplier = Math.max(1, Math.min(6.5, this.gainPercent / 100));
    if (this._gainNode) {
      this._audio.volume = 1;
      this._gainNode.gain.value = vol * gainMultiplier;
    } else {
      this._audio.volume = vol;
    }
    this._audio.playbackRate = this.speed;
  }

  async _acquireWakeLock() {
    if (!this.keepAwake || !('wakeLock' in navigator)) return;
    try {
      if (!this._wakeLock) {
        this._wakeLock = await navigator.wakeLock.request('screen');
        this._wakeLock.addEventListener('release', () => {
          this._wakeLock = null;
        });
      }
    } catch {
      // Ignore if battery saver or browser denies wake lock.
    }
  }

  async _releaseWakeLock() {
    if (this._wakeLock) {
      try { await this._wakeLock.release(); } catch {}
      this._wakeLock = null;
    }
  }

  setQueue(items, startIndex = 0) {
    this.stop(false);
    this._clearAudioCache();
    this.items = Array.isArray(items) ? items : [];
    this.index = Math.max(0, Math.min(startIndex, Math.max(0, this.items.length - 1)));
    this._partIndex = 0;
    this._parts = [];
    this._emitState('Gotowe. Naciśnij odtwarzanie.');
  }

  setOptions({ speed, volume, gainPercent, engine, voiceURI, keepAwake, ttsConfig }) {
    if (typeof speed === 'number') this.speed = speed;
    if (typeof volume === 'number') this.volume = volume;
    if (typeof gainPercent === 'number') this.gainPercent = gainPercent;
    if (typeof engine === 'string') this.engine = engine;
    if (typeof voiceURI === 'string') this.voiceURI = voiceURI;
    if (typeof keepAwake === 'boolean') {
      this.keepAwake = keepAwake;
      if (!keepAwake) this._releaseWakeLock();
      else if (this.playing) this._acquireWakeLock();
    }
    if (ttsConfig) this.ttsConfig = ttsConfig;
    this._applyGain();
  }

  _clearAudioCache() {
    for (const url of this._audioCache.values()) {
      URL.revokeObjectURL(url);
    }
    this._audioCache.clear();
  }

  getCurrentTitle() {
    return this.items[this.index]?.title || 'Audio Zadania';
  }

  _emitState(message) {
    this.onStateChange?.({
      playing: this.playing,
      paused: this.paused,
      index: this.index,
      total: this.items.length,
      title: this.getCurrentTitle(),
      message
    });
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  playAt(idx) {
    if (!this.items.length) return;
    this.index = Math.max(0, Math.min(idx, this.items.length - 1));
    this._partIndex = 0;
    this._parts = [];
    this.paused = false;
    this.play(true);
  }

  prev() {
    if (!this.items.length) return;
    if (this.index === 0) {
      this._partIndex = 0;
      this.play(true);
      return;
    }
    this.index--;
    this._partIndex = 0;
    this._parts = [];
    this.paused = false;
    this.play(true);
  }

  next() {
    if (!this.items.length) return;
    if (this.index + 1 >= this.items.length) {
      this._emitState('To ostatnie zadanie.');
      return;
    }
    this.index++;
    this._partIndex = 0;
    this._parts = [];
    this.paused = false;
    this.play(true);
  }

  pause() {
    if (!this.playing) return;
    this._playToken++;
    this.playing = false;
    this.paused = true;
    try { this._audio.pause(); } catch {}
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
    this._releaseWakeLock();
    this._updateMediaMetadata();
    this._emitState(`Wstrzymano: ${this.getCurrentTitle()}`);
  }

  stop(emit = true) {
    this._playToken++;
    this.playing = false;
    this.paused = false;
    this._partIndex = 0;
    this._parts = [];
    try {
      this._audio.pause();
      this._audio.removeAttribute('src');
      this._audio.load();
    } catch {}
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
    this._releaseWakeLock();
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'none'; } catch {}
    }
    if (emit) {
      this._emitState(this.items.length ? 'Zatrzymano.' : 'Dodaj zdjęcia lub wklej tekst, aby rozpocząć.');
    }
  }

  async play(restartCurrent = false) {
    if (!this.items.length) {
      this.onNotice?.('Najpierw przygotuj materiał.');
      return;
    }
    this._ensureAudioGraph();
    await this._acquireWakeLock();

    if (this.engine === 'server' && !restartCurrent && this.paused && this._audio.src) {
      this.playing = true;
      this.paused = false;
      this._applyGain();
      this._updateMediaMetadata();
      this._emitState(`Odtwarzanie: ${this.getCurrentTitle()}`);
      this._audio.play().catch((err) => {
        this.onError?.(err?.message || 'Nie udało się wznowić odtwarzania audio.');
      });
      return;
    }

    const token = ++this._playToken;
    this.playing = true;
    this.paused = false;
    this._updateMediaMetadata();

    const item = this.items[this.index];
    if (!this._parts.length || restartCurrent) {
      const limit = this.engine === 'server' ? 1400 : 280;
      const split = splitTextParts(item.text, limit);
      this._parts = split.map((part, idx) => (idx === 0 ? `${item.title}. ${part}` : part));
      this._partIndex = 0;
    }

    if (this.engine === 'server') {
      await this._playServerPart(token);
    } else {
      this._playBrowserPart(token);
    }
  }

  async _fetchTtsAudioUrl(spokenText) {
    const cacheKey = `${this.ttsConfig.mode}|${spokenText}`;
    if (this._audioCache.has(cacheKey)) {
      return this._audioCache.get(cacheKey);
    }

    let res;
    if (this.ttsConfig.mode === 'openai') {
      if (!this.ttsConfig.apiKey) {
        throw new Error('Brak klucza OpenAI API. Przełączono na głos telefonu.');
      }
      res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.ttsConfig.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'tts-1',
          voice: 'nova',
          input: spokenText,
          response_format: 'mp3'
        })
      });
    } else {
      if (!this.ttsConfig.url || !this.ttsConfig.token) {
        throw new Error('Brak połączenia z serwerem. Przełączono na głos telefonu.');
      }
      res = await fetch(`${this.ttsConfig.url}/tts`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.ttsConfig.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ text: spokenText })
      });
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(errData?.error || `Serwer głosu nie jest dostępny (kod ${res.status}).`);
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    this._audioCache.set(cacheKey, url);
    return url;
  }

  async _playServerPart(token) {
    const spoken = this._parts[this._partIndex];
    if (!spoken) {
      this._advancePartOrTask();
      return;
    }
    this._emitState(`Ładowanie głosu: ${this.getCurrentTitle()}…`);
    try {
      const audioUrl = await this._fetchTtsAudioUrl(spoken);
      if (token !== this._playToken || !this.playing) return;
      this._audio.src = audioUrl;
      this._applyGain();
      this._updateMediaMetadata();
      this._emitState(`Odtwarzanie: ${this.getCurrentTitle()}`);
      await this._audio.play();
    } catch (err) {
      if (token !== this._playToken || !this.playing) return;
      this.onNotice?.(`${err.message} Używam głosu wbudowanego w przeglądarkę.`);
      this.engine = 'browser';
      const limit = 280;
      const item = this.items[this.index];
      const split = splitTextParts(item.text, limit);
      this._parts = split.map((part, idx) => (idx === 0 ? `${item.title}. ${part}` : part));
      this._partIndex = 0;
      this._playBrowserPart(token);
    }
  }

  _playBrowserPart(token) {
    if (!('speechSynthesis' in window)) {
      this.onError?.('Ta przeglądarka nie obsługuje syntezy mowy.');
      this.stop(false);
      return;
    }
    const spoken = this._parts[this._partIndex];
    if (!spoken) {
      this._advancePartOrTask();
      return;
    }

    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(spoken);
    utter.lang = 'pl-PL';
    utter.rate = this.speed;
    utter.volume = Math.max(0, Math.min(1, this.volume));

    const voices = window.speechSynthesis.getVoices() || [];
    const chosen =
      voices.find((v) => v.voiceURI === this.voiceURI) ||
      voices.find((v) => v.lang?.toLowerCase().startsWith('pl') && v.localService) ||
      voices.find((v) => v.lang?.toLowerCase().startsWith('pl'));
    if (chosen) utter.voice = chosen;

    utter.onstart = () => {
      if (token !== this._playToken) return;
      this._emitState(`Odtwarzanie: ${this.getCurrentTitle()}`);
    };
    utter.onend = () => {
      if (token !== this._playToken || !this.playing) return;
      this._advancePartOrTask();
    };
    utter.onerror = (e) => {
      if (token !== this._playToken || !this.playing) return;
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      this.onError?.('Błąd głosu przeglądarki. Sprawdź polski głos w ustawieniach iPhone.');
      this.stop(false);
    };

    this._emitState(`Odtwarzanie: ${this.getCurrentTitle()}`);
    window.speechSynthesis.speak(utter);
  }

  _advancePartOrTask() {
    if (!this.playing) return;
    if (this._partIndex + 1 < this._parts.length) {
      this._partIndex++;
      const token = ++this._playToken;
      if (this.engine === 'server') this._playServerPart(token);
      else this._playBrowserPart(token);
      return;
    }
    if (this.index + 1 < this.items.length) {
      this.index++;
      this._partIndex = 0;
      this._parts = [];
      this.play(true);
      return;
    }
    this.index = 0;
    this._partIndex = 0;
    this._parts = [];
    this.playing = false;
    this.paused = false;
    this._releaseWakeLock();
    this._updateMediaMetadata();
    this._emitState('Odtwarzanie zakończone.');
  }

  playReadyBeep() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = this._audioCtx || new Ctx();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
      if (!this._audioCtx) {
        setTimeout(() => ctx.close().catch(() => {}), 300);
      }
    } catch {
      // Ignore if audio context not unlocked yet.
    }
  }
}
