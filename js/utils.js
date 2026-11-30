// Utilidades compartidas — Araí Master Suite 2.0

export function uid() {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
    const total = Math.round(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function sanitizeFilename(name, fallback = 'Arai_Archivo') {
    const cleaned = (name || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return cleaned || fallback;
}

export function escapeHtml(str = '') {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function nextFrame() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

export function showToast(message, type = 'info', duration = 4200) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
        el.style.opacity = '0';
        el.style.transform = 'translateY(-6px)';
        el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
        setTimeout(() => el.remove(), 220);
    }, duration);
}

export function bindDropzone(dropzoneEl, onFiles) {
    if (!dropzoneEl) return;
    ['dragenter', 'dragover'].forEach((ev) => {
        dropzoneEl.addEventListener(ev, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzoneEl.classList.add('drag-over');
        });
    });
    ['dragleave', 'drop'].forEach((ev) => {
        dropzoneEl.addEventListener(ev, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzoneEl.classList.remove('drag-over');
        });
    });
    dropzoneEl.addEventListener('drop', (e) => {
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length > 0) onFiles(files);
    });
}
