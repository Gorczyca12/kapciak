const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
let tesseractLoadPromise = null;

function ensureTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractLoadPromise) return tesseractLoadPromise;
  tesseractLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TESSERACT_CDN;
    script.async = true;
    script.onload = () => {
      if (window.Tesseract) resolve(window.Tesseract);
      else reject(new Error('Nie udało się zainicjować silnika OCR.'));
    };
    script.onerror = () => {
      tesseractLoadPromise = null;
      reject(new Error('Nie można pobrać silnika OCR. Sprawdź połączenie z internetem przy pierwszym uruchomieniu.'));
    };
    document.head.appendChild(script);
  });
  return tesseractLoadPromise;
}

async function loadImageToCanvas(file, maxDimension, grayscaleBoost) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Nie można otworzyć obrazu: ${file.name || 'zdjęcie'}`));
      el.src = url;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: grayscaleBoost });
    ctx.drawImage(img, 0, 0, width, height);

    if (grayscaleBoost) {
      const imgData = ctx.getImageData(0, 0, width, height);
      const data = imgData.data;
      // Simple luminance + mild contrast boost improves Polish diacritics in textbook photos.
      for (let i = 0; i < data.length; i += 4) {
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        const boosted = Math.max(0, Math.min(255, (lum - 128) * 1.25 + 128));
        data[i] = boosted;
        data[i + 1] = boosted;
        data[i + 2] = boosted;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function fileToResizedDataUrl(file, maxDimension = 1800, quality = 0.85) {
  const canvas = await loadImageToCanvas(file, maxDimension, false);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function recognizePhotos(files, { onProgress, signal } = {}) {
  if (!files || files.length === 0 || files.length > 10) {
    throw new Error('Wybierz od 1 do 10 zdjęć.');
  }

  onProgress?.('Ładowanie lokalnego silnika OCR (język polski)…', 0.05);
  const Tesseract = await ensureTesseract();
  if (signal?.aborted) throw new Error('Anulowano.');

  let currentIndex = 0;
  const worker = await Tesseract.createWorker('pol', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        const overall = (currentIndex + m.progress) / files.length;
        const pct = Math.round(m.progress * 100);
        onProgress?.(`Rozpoznawanie zdjęcia ${currentIndex + 1} z ${files.length} (${pct}%)…`, overall);
      }
    }
  });

  try {
    const perPhoto = [];
    let totalLength = 0;
    for (let i = 0; i < files.length; i++) {
      if (signal?.aborted) throw new Error('Anulowano.');
      currentIndex = i;
      onProgress?.(`Rozpoznawanie zdjęcia ${i + 1} z ${files.length}…`, i / files.length);
      const canvas = await loadImageToCanvas(files[i], 2000, true);
      if (signal?.aborted) throw new Error('Anulowano.');
      const result = await worker.recognize(canvas);
      const text = (result?.data?.text || '').trim();
      if (!text) {
        throw new Error(`Zdjęcie ${i + 1} jest nieczytelne. Dodaj wyraźniejsze zdjęcie.`);
      }
      totalLength += text.length;
      if (totalLength > 40000) {
        throw new Error('Za dużo tekstu. Przygotuj mniej zdjęć naraz.');
      }
      perPhoto.push({
        title: `Zdjęcie ${i + 1}`,
        text
      });
    }
    return perPhoto;
  } finally {
    await worker.terminate().catch(() => {});
  }
}
