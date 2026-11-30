// Módulo 2: Audio Intelligence 2.0 — Audios de WhatsApp (.ogg/.opus/.m4a/.aac) + Grabador → MP3 / WAV
import {
    uid,
    formatBytes,
    formatDuration,
    sanitizeFilename,
    escapeHtml,
    triggerDownload,
    nextFrame,
    showToast,
    bindDropzone,
} from './utils.js';

const DEFAULT_WAV_SAMPLE_RATE = 44100;
const MP3_PRESETS = {
    ultra: { label: '48 kbps', kbps: 48, sampleRate: 22050 },
    voice: { label: '64 kbps', kbps: 64, sampleRate: 44100 },
    high: { label: '128 kbps', kbps: 128, sampleRate: 44100 },
};
const OPUS_FALLBACK_CDN = 'https://cdn.jsdelivr.net/npm/ogg-opus-decoder@1.6.13/dist/ogg-opus-decoder.min.js';

let opusDecoderLoaderPromise = null;

function loadOggOpusDecoder() {
    if (window['ogg-opus-decoder']?.OggOpusDecoder) {
        return Promise.resolve(window['ogg-opus-decoder'].OggOpusDecoder);
    }
    if (!opusDecoderLoaderPromise) {
        opusDecoderLoaderPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = OPUS_FALLBACK_CDN;
            script.async = true;
            script.onload = () => {
                const Cls = window['ogg-opus-decoder']?.OggOpusDecoder || window.OggOpusDecoder;
                if (Cls) resolve(Cls);
                else reject(new Error('No se encontró el decodificador Ogg/Opus.'));
            };
            script.onerror = () => reject(new Error('No se pudo descargar el decodificador auxiliar de Ogg/Opus.'));
            document.head.appendChild(script);
        });
    }
    return opusDecoderLoaderPromise;
}

function looksLikeOgg(fileName, arrayBuffer) {
    if (/\.(ogg|opus|oga)$/i.test(fileName || '')) return true;
    if (arrayBuffer.byteLength >= 4) {
        const bytes = new Uint8Array(arrayBuffer, 0, 4);
        // Magic bytes "OggS"
        return bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53;
    }
    return false;
}

function pickRecorderMimeType() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/ogg;codecs=opus',
    ];
    return candidates.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
}

// Decodifica cualquier audio a { samples: Float32Array (mono), sampleRate, duration }
async function decodeAndNormalizeMono(blob, fileName, audioCtx, targetSampleRate = DEFAULT_WAV_SAMPLE_RATE) {
    const rawBuffer = await blob.arrayBuffer();
    let audioBuffer = null;
    let usedFallback = false;

    try {
        // slice(0) porque decodeAudioData desvincula el ArrayBuffer en algunos navegadores
        audioBuffer = await audioCtx.decodeAudioData(rawBuffer.slice(0));
    } catch (nativeErr) {
        if (looksLikeOgg(fileName, rawBuffer)) {
            try {
                const OggOpusDecoder = await loadOggOpusDecoder();
                const decoder = new OggOpusDecoder();
                await decoder.ready;
                const decoded = await decoder.decodeFile(new Uint8Array(rawBuffer));
                decoder.free();

                if (!decoded.channelData || decoded.channelData.length === 0 || decoded.samplesDecoded === 0) {
                    throw new Error('El archivo Ogg/Opus no contiene muestras de audio válidas.');
                }

                const chCount = decoded.channelData.length;
                const sr = decoded.sampleRate || 48000;
                const len = decoded.channelData[0].length;
                audioBuffer = audioCtx.createBuffer(chCount, len, sr);
                for (let ch = 0; ch < chCount; ch++) {
                    audioBuffer.copyToChannel(decoded.channelData[ch], ch);
                }
                usedFallback = true;
            } catch (opusErr) {
                throw new Error(
                    `Este navegador no pudo decodificar "${fileName}" (${opusErr.message || 'Ogg/Opus'}). Probá abrir la app en Chrome/Edge o convertirlo primero.`
                );
            }
        } else {
            const ext = (fileName.split('.').pop() || '').toUpperCase();
            throw new Error(
                `Formato ${ext || 'de audio'} no soportado de forma nativa en este navegador para "${fileName}". Sugerencia: usá Chrome/Edge o exportá el audio como MP3/M4A/OGG.`
            );
        }
    }

    // Normalizar SIEMPRE a targetSampleRate Mono usando OfflineAudioContext (corrige mezcla de distintas frecuencias y estéreo)
    const targetLength = Math.max(1, Math.ceil(audioBuffer.duration * targetSampleRate));
    const offline = new OfflineAudioContext(1, targetLength, targetSampleRate);
    const source = offline.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();

    return {
        samples: rendered.getChannelData(0),
        sampleRate: targetSampleRate,
        duration: rendered.duration,
        usedFallback,
    };
}

// Codificador WAV 16-bit PCM Mono correcto
function encodeWavMono(samples, sampleRate) {
    const dataLength = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataLength);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataLength, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // 1 channel (Mono)
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // ByteRate = SampleRate * NumChannels * Bits/8
    view.setUint16(32, 2, true); // BlockAlign = NumChannels * Bits/8
    view.setUint16(34, 16, true); // BitsPerSample
    writeStr(36, 'data');
    view.setUint32(40, dataLength, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
    }

    return new Blob([buffer], { type: 'audio/wav' });
}

// Codificador MP3 Mono (lamejs) por bloques asíncronos para no congelar la UI en celulares
async function encodeMp3MonoAsync(samples, sampleRate, kbps = 128, onProgress = null) {
    if (!window.lamejs || !window.lamejs.Mp3Encoder) {
        throw new Error('El motor MP3 (lamejs) todavía no está disponible. Verificá tu conexión.');
    }
    const encoder = new window.lamejs.Mp3Encoder(1, sampleRate, kbps);
    const pcm = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }

    const mp3Chunks = [];
    const blockSize = 1152;
    const total = pcm.length;
    let blocksSinceYield = 0;

    for (let i = 0; i < total; i += blockSize) {
        const slice = pcm.subarray(i, i + blockSize);
        const encoded = encoder.encodeBuffer(slice);
        if (encoded.length > 0) mp3Chunks.push(new Uint8Array(encoded));

        blocksSinceYield++;
        if (blocksSinceYield >= 120) {
            blocksSinceYield = 0;
            if (onProgress) onProgress(i / total);
            await nextFrame();
        }
    }

    const end = encoder.flush();
    if (end.length > 0) mp3Chunks.push(new Uint8Array(end));
    if (onProgress) onProgress(1);

    return new Blob(mp3Chunks, { type: 'audio/mpeg' });
}

export function initAudioStudio() {
    const state = {
        items: [], // { id, name, blob, url, size, ext, duration, warning }
        mode: 'merge', // 'merge' | 'separate'
        format: 'mp3', // 'mp3' | 'wav'
        preset: 'voice', // 'ultra' (48k) | 'voice' (64k) | 'high' (128k)
        recording: false,
        busy: false,
        recSeconds: 0,
        recorder: null,
        stream: null,
        timerId: null,
    };

    const recBtn = document.getElementById('audioRecBtn');
    const recIcon = document.getElementById('audioRecIcon');
    const recStatus = document.getElementById('audioRecStatus');
    const recTimer = document.getElementById('audioRecTimer');
    const fileInput = document.getElementById('audioFileInput');
    const dropzone = document.getElementById('audioDropzone');
    const compatBanner = document.getElementById('audioCompatBanner');
    const bitrateField = document.getElementById('audioBitrateField');
    const outputNameField = document.getElementById('audioOutputNameField');
    const outputNameInput = document.getElementById('audioOutputName');
    const gapOption = document.getElementById('audioGapOption');
    const addGapCheck = document.getElementById('audioAddGap');
    const toolbar = document.getElementById('audioToolbar');
    const statsEl = document.getElementById('audioStats');
    const clearBtn = document.getElementById('audioClearBtn');
    const listEl = document.getElementById('audioItemsList');
    const exportBtn = document.getElementById('audioExportBtn');
    const exportLabel = document.getElementById('audioExportLabel');
    const progressWrap = document.getElementById('audioProgressWrap');
    const progressText = document.getElementById('audioProgressText');
    const progressPct = document.getElementById('audioProgressPct');
    const progressBar = document.getElementById('audioProgressBar');

    // Modos, formatos y compresión MP3
    document.querySelectorAll('[data-audio-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.mode = btn.dataset.audioMode;
            document.querySelectorAll('[data-audio-mode]').forEach((b) => b.classList.toggle('active', b === btn));
            updateExportUi();
        });
    });

    document.querySelectorAll('[data-audio-format]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.format = btn.dataset.audioFormat;
            document.querySelectorAll('[data-audio-format]').forEach((b) => b.classList.toggle('active', b === btn));
            render();
        });
    });

    document.querySelectorAll('[data-audio-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.preset = btn.dataset.audioPreset;
            document.querySelectorAll('[data-audio-preset]').forEach((b) => b.classList.toggle('active', b === btn));
            render();
        });
    });

    function updateExportUi() {
        const preset = MP3_PRESETS[state.preset] || MP3_PRESETS.voice;
        const fmt = state.format === 'mp3' ? `MP3 (${preset.label})` : 'WAV';
        const isMerge = state.mode === 'merge';
        outputNameField.hidden = !isMerge;
        gapOption.hidden = !isMerge;
        if (bitrateField) bitrateField.hidden = state.format !== 'mp3';

        if (isMerge) {
            exportLabel.textContent = state.items.length > 1
                ? `Unir ${state.items.length} audios en 1 ${fmt}`
                : `Convertir y Descargar en ${fmt}`;
        } else {
            exportLabel.textContent = `Convertir ${state.items.length || ''} por separado a ${fmt}`.replace(/\s+/g, ' ');
        }
        exportBtn.disabled = state.items.length === 0 || state.busy || state.recording;
    }

    function setProgress(visible, pct = 0, text = '') {
        progressWrap.hidden = !visible;
        progressPct.textContent = `${Math.round(pct)}%`;
        progressBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
        if (text) progressText.textContent = text;
    }

    function addAudioBlob(blob, name) {
        const url = URL.createObjectURL(blob);
        const ext = (name.split('.').pop() || 'audio').toUpperCase();
        const item = {
            id: uid(),
            name,
            blob,
            url,
            size: blob.size,
            ext,
            duration: null,
            warning: '',
        };

        // Detectar duración y compatibilidad de reproducción sin bloquear
        const probe = new Audio();
        probe.preload = 'metadata';
        probe.onloadedmetadata = () => {
            if (Number.isFinite(probe.duration)) {
                item.duration = probe.duration;
                render();
            }
        };
        probe.onerror = () => {
            if (/\.(ogg|opus|oga)$/i.test(name)) {
                item.warning = 'Este navegador no reproduce .OGG/.OPUS nativamente, pero Araí intentará decodificarlo automáticamente al convertir.';
            } else if (/\.(aac|m4a|3gp|amr)$/i.test(name)) {
                item.warning = 'Formato móvil detectado: si el navegador no soporta este códec de forma nativa, te avisaremos al convertir.';
            }
            render();
        };
        probe.src = url;

        state.items.push(item);
        render();
    }

    function handleFiles(files) {
        const audioFiles = files.filter(
            (f) => f.type.startsWith('audio/') || /\.(ogg|opus|oga|m4a|aac|mp3|wav|webm|flac|3gp|amr|mp4)$/i.test(f.name)
        );
        if (audioFiles.length === 0) {
            showToast('Seleccioná archivos de audio válidos (.ogg, .opus, .m4a, .aac, .mp3, .wav).', 'warn');
            return;
        }
        audioFiles.forEach((f) => addAudioBlob(f, f.name));
        showToast(`Se agregaron ${audioFiles.length} audio(s) a la cola.`, 'success');
    }

    fileInput.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length) handleFiles(files);
        fileInput.value = '';
    });

    bindDropzone(dropzone, handleFiles);

    // Grabador de micrófono con liberación limpia de tracks
    async function toggleRecording() {
        if (state.recording) {
            state.recorder?.stop();
            return;
        }

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showToast('Tu navegador no permite grabar micrófono en este contexto (requiere HTTPS o localhost).', 'error', 5500);
            return;
        }

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mimeType = pickRecorderMimeType();
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            const chunks = [];

            state.stream = stream;
            state.recorder = recorder;
            state.recording = true;
            state.recSeconds = 0;

            recorder.ondataavailable = (ev) => {
                if (ev.data && ev.data.size > 0) chunks.push(ev.data);
            };

            recorder.onstop = () => {
                clearInterval(state.timerId);
                state.stream?.getTracks().forEach((t) => t.stop());
                state.stream = null;
                state.recorder = null;
                state.recording = false;

                const actualMime = recorder.mimeType || mimeType || 'audio/webm';
                const ext = actualMime.includes('mp4') ? 'm4a' : actualMime.includes('ogg') ? 'ogg' : 'webm';
                const blob = new Blob(chunks, { type: actualMime });
                const num = state.items.length + 1;
                if (blob.size > 0) {
                    addAudioBlob(blob, `Grabacion_Voz_${num}.${ext}`);
                    showToast('Grabación guardada en la cola.', 'success');
                }
                recBtn.classList.remove('recording');
                recStatus.textContent = 'Grabar nota de voz';
                recTimer.textContent = '00:00';
                recIcon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="28" height="28"><path stroke-linecap="round" stroke-linejoin="round" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"/></svg>`;
                updateExportUi();
            };

            recorder.start();
            recBtn.classList.add('recording');
            recStatus.textContent = 'Grabando… tocá para detener';
            recIcon.innerHTML = `<div style="width:20px;height:20px;border-radius:4px;background:#fff;"></div>`;
            recTimer.textContent = '00:00';

            state.timerId = setInterval(() => {
                state.recSeconds += 1;
                recTimer.textContent = formatDuration(state.recSeconds);
            }, 1000);
            updateExportUi();
        } catch (err) {
            console.error(err);
            showToast('No se pudo acceder al micrófono. Verificá los permisos del navegador.', 'error', 5000);
        }
    }

    recBtn.addEventListener('click', toggleRecording);

    clearBtn.addEventListener('click', () => {
        state.items.forEach((it) => URL.revokeObjectURL(it.url));
        state.items = [];
        compatBanner.hidden = true;
        render();
    });

    function moveItem(index, delta) {
        const target = index + delta;
        if (target < 0 || target >= state.items.length) return;
        const copy = [...state.items];
        const [moved] = copy.splice(index, 1);
        copy.splice(target, 0, moved);
        state.items = copy;
        render();
    }

    function removeItem(id) {
        const idx = state.items.findIndex((i) => i.id === id);
        if (idx === -1) return;
        const [removed] = state.items.splice(idx, 1);
        URL.revokeObjectURL(removed.url);
        render();
    }

    function render() {
        const total = state.items.length;
        const totalBytes = state.items.reduce((acc, a) => acc + a.size, 0);
        const totalDuration = state.items.reduce((acc, a) => acc + (a.duration || 0), 0);

        toolbar.hidden = total === 0;
        const durText = totalDuration > 0 ? ` · Duración: ${formatDuration(totalDuration)}` : '';
        let estText = '';
        if (totalDuration > 0 && state.format === 'mp3') {
            const preset = MP3_PRESETS[state.preset] || MP3_PRESETS.voice;
            const estBytes = Math.round((totalDuration * preset.kbps * 1000) / 8);
            estText = ` · Salida aprox. (${preset.label}): ~${formatBytes(estBytes)}`;
        }
        statsEl.textContent = `${total} audio(s) · Origen: ${formatBytes(totalBytes)}${durText}${estText}`;
        updateExportUi();

        if (total === 0) {
            listEl.innerHTML = `
                <div class="empty-state">
                    <p>Aún no hay audios en la cola.</p>
                    <small>Grabá una nota con el micrófono o subí varios audios de WhatsApp para convertirlos o unirlos.</small>
                </div>`;
            return;
        }

        listEl.innerHTML = '';
        state.items.forEach((item, idx) => {
            const card = document.createElement('article');
            card.className = 'item-card';
            const durBadge = item.duration ? `<span class="badge">${formatDuration(item.duration)}</span>` : '';
            const warnHtml = item.warning ? `<div class="item-warning">⚠️ ${escapeHtml(item.warning)}</div>` : '';

            card.innerHTML = `
                <div class="item-top">
                    <span class="item-index">${idx + 1}</span>
                    <div class="item-meta">
                        <p class="item-title">${escapeHtml(item.name)}</p>
                        <div class="badges-row">
                            <span class="badge badge-violet">${escapeHtml(item.ext)}</span>
                            <span class="badge">${formatBytes(item.size)}</span>
                            ${durBadge}
                        </div>
                    </div>
                </div>
                <audio class="audio-player" controls preload="metadata" src="${item.url}"></audio>
                ${warnHtml}
                <div class="item-actions">
                    <button type="button" class="action-btn" data-act="up" ${idx === 0 ? 'disabled' : ''}>↑ Subir</button>
                    <button type="button" class="action-btn" data-act="down" ${idx === total - 1 ? 'disabled' : ''}>↓ Bajar</button>
                    <button type="button" class="action-btn action-btn-danger" data-act="delete">🗑 Eliminar</button>
                </div>
            `;

            card.querySelector('[data-act="up"]').addEventListener('click', () => moveItem(idx, -1));
            card.querySelector('[data-act="down"]').addEventListener('click', () => moveItem(idx, 1));
            card.querySelector('[data-act="delete"]').addEventListener('click', () => removeItem(item.id));
            listEl.appendChild(card);
        });
    }

    exportBtn.addEventListener('click', async () => {
        if (state.items.length === 0 || state.busy) return;
        if (state.format === 'mp3' && !window.lamejs) {
            showToast('El motor MP3 aún está cargando. Esperá unos segundos o elegí WAV.', 'warn');
            return;
        }

        state.busy = true;
        compatBanner.hidden = true;
        updateExportUi();
        setProgress(true, 3, 'Inicializando motor de audio…');

        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const audioCtx = new AudioCtx();
        const preset = MP3_PRESETS[state.preset] || MP3_PRESETS.voice;
        const targetSr = state.format === 'mp3' ? preset.sampleRate : DEFAULT_WAV_SAMPLE_RATE;

        try {
            const decodedList = [];
            const failedList = [];

            for (let i = 0; i < state.items.length; i++) {
                const item = state.items[i];
                const pct = 5 + ((i + 1) / state.items.length) * 45;
                setProgress(true, pct, `Decodificando (${i + 1}/${state.items.length}): ${item.name}`);
                await nextFrame();

                try {
                    const norm = await decodeAndNormalizeMono(item.blob, item.name, audioCtx, targetSr);
                    item.warning = norm.usedFallback ? 'Decodificado con motor auxiliar Ogg/Opus.' : '';
                    decodedList.push({ item, ...norm });
                } catch (err) {
                    item.warning = err.message;
                    failedList.push({ name: item.name, reason: err.message });
                }
            }

            render();

            if (failedList.length > 0) {
                compatBanner.hidden = false;
                compatBanner.innerHTML = `<strong>Atención (${failedList.length} archivo(s) requirieron atención):</strong><br>` +
                    failedList.map((f) => `• ${escapeHtml(f.name)}: ${escapeHtml(f.reason)}`).join('<br>');
            }

            if (decodedList.length === 0) {
                showToast('No se pudo decodificar ninguno de los audios seleccionados.', 'error', 5500);
                return;
            }

            const ext = state.format;

            if (state.mode === 'merge') {
                const gapSamples = addGapCheck.checked && decodedList.length > 1
                    ? Math.round(targetSr * 0.5)
                    : 0;
                const totalLen = decodedList.reduce(
                    (acc, d, idx) => acc + d.samples.length + (idx < decodedList.length - 1 ? gapSamples : 0),
                    0
                );
                const merged = new Float32Array(totalLen);
                let offset = 0;
                decodedList.forEach((d, idx) => {
                    merged.set(d.samples, offset);
                    offset += d.samples.length;
                    if (idx < decodedList.length - 1) offset += gapSamples;
                });

                setProgress(true, 55, `Codificando audio unificado a ${ext.toUpperCase()}…`);
                await nextFrame();

                let outBlob;
                if (ext === 'mp3') {
                    outBlob = await encodeMp3MonoAsync(merged, targetSr, preset.kbps, (p) => {
                        setProgress(true, 55 + p * 43, `Codificando MP3 ${preset.label} (${Math.round(p * 100)}%)…`);
                    });
                } else {
                    outBlob = encodeWavMono(merged, targetSr);
                    setProgress(true, 98, 'Empaquetando WAV…');
                }

                const base = sanitizeFilename(outputNameInput.value, 'Arai_Audio_Unificado');
                const filename = `${base}.${ext}`;
                triggerDownload(outBlob, filename);
                setProgress(true, 100, '¡Audio listo!');
                showToast(
                    `Descargado: ${filename} (${formatBytes(outBlob.size)} · ${formatDuration(merged.length / targetSr)})`,
                    'success',
                    5500
                );
            } else {
                // Exportar cada audio por separado
                for (let i = 0; i < decodedList.length; i++) {
                    const { item, samples } = decodedList[i];
                    const basePct = 50 + (i / decodedList.length) * 48;
                    setProgress(true, basePct, `Codificando (${i + 1}/${decodedList.length}): ${item.name}`);
                    await nextFrame();

                    let outBlob;
                    if (ext === 'mp3') {
                        outBlob = await encodeMp3MonoAsync(samples, targetSr, preset.kbps, (p) => {
                            setProgress(true, basePct + (p * 48) / decodedList.length, `Codificando MP3 ${preset.label} (${i + 1}/${decodedList.length})…`);
                        });
                    } else {
                        outBlob = encodeWavMono(samples, targetSr);
                    }

                    const rawBase = item.name.replace(/\.[^.]+$/, '');
                    const filename = `${sanitizeFilename(rawBase, `audio_${i + 1}`)}.${ext}`;
                    triggerDownload(outBlob, filename);
                    if (i < decodedList.length - 1) {
                        await new Promise((r) => setTimeout(r, 320));
                    }
                }
                setProgress(true, 100, '¡Conversión completada!');
                showToast(`Se convirtieron y descargaron ${decodedList.length} archivo(s) en ${ext.toUpperCase()} (${ext === 'mp3' ? preset.label : '16-bit'}).`, 'success', 5500);
            }
        } catch (err) {
            console.error(err);
            showToast(`Error al procesar audio: ${err.message || err}`, 'error', 6000);
        } finally {
            audioCtx.close().catch(() => {});
            state.busy = false;
            updateExportUi();
            setTimeout(() => setProgress(false), 1200);
        }
    });

    render();
}
