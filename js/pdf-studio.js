// Módulo 1: PDF Studio 2.0 — Imágenes (JPEG Canvas inteligente + Rotar + Reordenar) + Notas → PDF
import {
    uid,
    formatBytes,
    sanitizeFilename,
    escapeHtml,
    triggerDownload,
    nextFrame,
    showToast,
    bindDropzone,
} from './utils.js';

const QUALITY_PROFILES = {
    light: { label: 'NotebookLM Liviano', maxDim: 1280, quality: 0.72 },
    hd: { label: 'Alta Definición', maxDim: 2048, quality: 0.88 },
};

export function initPdfStudio() {
    const state = {
        items: [], // { id, type: 'image'|'text', ... }
        selectedIds: new Set(),
        lastSelectedId: null,
        quality: 'light',
        layout: 'single', // 'single' | 'continuous'
        busy: false,
        lightboxId: null,
    };

    const titleInput = document.getElementById('pdfTitle');
    const headerCheck = document.getElementById('pdfIncludeHeader');
    const imageInput = document.getElementById('pdfImageInput');
    const dropzone = document.getElementById('pdfDropzone');
    const addNoteBtn = document.getElementById('pdfAddNoteBtn');
    const toolbar = document.getElementById('pdfToolbar');
    const statsEl = document.getElementById('pdfStats');
    const clearBtn = document.getElementById('pdfClearBtn');
    const batchBar = document.getElementById('pdfBatchBar');
    const selectAllBtn = document.getElementById('pdfSelectAllBtn');
    const selectLandscapeBtn = document.getElementById('pdfSelectLandscapeBtn');
    const selectedCountEl = document.getElementById('pdfSelectedCount');
    const batchLeftBtn = document.getElementById('pdfBatchLeftBtn');
    const batchRightBtn = document.getElementById('pdfBatchRightBtn');
    const batch180Btn = document.getElementById('pdfBatch180Btn');
    const listEl = document.getElementById('pdfItemsList');
    const exportBtn = document.getElementById('pdfExportBtn');
    const progressWrap = document.getElementById('pdfProgressWrap');
    const progressText = document.getElementById('pdfProgressText');
    const progressPct = document.getElementById('pdfProgressPct');
    const progressBar = document.getElementById('pdfProgressBar');

    // Lightbox Zoom
    const lightboxEl = document.getElementById('pdfLightbox');
    const lbTitle = document.getElementById('lbTitle');
    const lbMeta = document.getElementById('lbMeta');
    const lbImage = document.getElementById('lbImage');
    const lbCloseBtn = document.getElementById('lbCloseBtn');
    const lbPrevBtn = document.getElementById('lbPrevBtn');
    const lbNextBtn = document.getElementById('lbNextBtn');
    const lbRotLeftBtn = document.getElementById('lbRotLeftBtn');
    const lbRot180Btn = document.getElementById('lbRot180Btn');
    const lbRotRightBtn = document.getElementById('lbRotRightBtn');

    function getImageItems() {
        return state.items.filter((i) => i.type === 'image');
    }

    function updateLightbox() {
        if (!lightboxEl || !state.lightboxId) return;
        const images = getImageItems();
        const imgIdx = images.findIndex((i) => i.id === state.lightboxId);
        if (imgIdx === -1) {
            closeLightbox();
            return;
        }
        const item = images[imgIdx];
        const globalIdx = state.items.findIndex((i) => i.id === item.id);
        lbTitle.textContent = `#${globalIdx + 1} · ${item.name}`;
        const dims = item.width ? `${item.width}×${item.height}px · ` : '';
        lbMeta.textContent = `Foto ${imgIdx + 1} de ${images.length} · ${dims}${formatBytes(item.size)} · Rotación: ${item.rotation}°`;
        lbImage.src = item.url;
        lbImage.alt = item.name;
        lbImage.style.transform = `rotate(${item.rotation}deg)`;
        lbImage.classList.toggle('rotated-sideways', item.rotation === 90 || item.rotation === 270);
        lbPrevBtn.disabled = imgIdx <= 0;
        lbNextBtn.disabled = imgIdx >= images.length - 1;
    }

    function openLightbox(id) {
        if (!lightboxEl) return;
        state.lightboxId = id;
        lightboxEl.hidden = false;
        document.body.style.overflow = 'hidden';
        updateLightbox();
    }

    function closeLightbox() {
        if (!lightboxEl) return;
        state.lightboxId = null;
        lightboxEl.hidden = true;
        document.body.style.overflow = '';
    }

    function stepLightbox(delta) {
        if (!state.lightboxId) return;
        const images = getImageItems();
        const idx = images.findIndex((i) => i.id === state.lightboxId);
        const next = images[idx + delta];
        if (next) {
            state.lightboxId = next.id;
            updateLightbox();
        }
    }

    lbCloseBtn?.addEventListener('click', closeLightbox);
    lightboxEl?.querySelector('[data-lb-close]')?.addEventListener('click', closeLightbox);
    lbPrevBtn?.addEventListener('click', () => stepLightbox(-1));
    lbNextBtn?.addEventListener('click', () => stepLightbox(1));
    lbRotLeftBtn?.addEventListener('click', () => {
        if (state.lightboxId) rotateItem(state.lightboxId, -90);
    });
    lbRot180Btn?.addEventListener('click', () => {
        if (state.lightboxId) rotateItem(state.lightboxId, 180);
    });
    lbRotRightBtn?.addEventListener('click', () => {
        if (state.lightboxId) rotateItem(state.lightboxId, 90);
    });

    document.addEventListener('keydown', (e) => {
        if (!state.lightboxId) return;
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowLeft') stepLightbox(-1);
        else if (e.key === 'ArrowRight') stepLightbox(1);
        else if (e.key.toLowerCase() === 'l') rotateItem(state.lightboxId, -90);
        else if (e.key.toLowerCase() === 'r') rotateItem(state.lightboxId, 90);
        else if (e.key.toLowerCase() === 'f') rotateItem(state.lightboxId, 180);
    });

    // Selectores de calidad y diseño
    document.querySelectorAll('[data-pdf-quality]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.quality = btn.dataset.pdfQuality;
            document.querySelectorAll('[data-pdf-quality]').forEach((b) => b.classList.toggle('active', b === btn));
        });
    });

    document.querySelectorAll('[data-pdf-layout]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.layout = btn.dataset.pdfLayout;
            document.querySelectorAll('[data-pdf-layout]').forEach((b) => b.classList.toggle('active', b === btn));
        });
    });

    function addImages(files) {
        const valid = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name));
        if (valid.length === 0) {
            showToast('Seleccioná archivos de imagen válidos (JPG, PNG o WEBP).', 'warn');
            return;
        }
        valid.forEach((file) => {
            const url = URL.createObjectURL(file);
            const item = {
                id: uid(),
                type: 'image',
                file,
                name: file.name,
                size: file.size,
                url,
                rotation: 0,
                width: 0,
                height: 0,
            };
            const probe = new Image();
            probe.onload = () => {
                item.width = probe.naturalWidth;
                item.height = probe.naturalHeight;
                render();
            };
            probe.src = url;
            state.items.push(item);
        });
        render();
        showToast(`Se agregaron ${valid.length} imagen(es) a la cola.`, 'success');
    }

    imageInput.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length) addImages(files);
        imageInput.value = '';
    });

    bindDropzone(dropzone, addImages);

    addNoteBtn.addEventListener('click', () => {
        const noteCount = state.items.filter((i) => i.type === 'text').length + 1;
        state.items.push({
            id: uid(),
            type: 'text',
            heading: `Nota ${noteCount}`,
            content: '',
        });
        render();
    });

    clearBtn.addEventListener('click', () => {
        state.items.forEach((it) => {
            if (it.url) URL.revokeObjectURL(it.url);
        });
        state.items = [];
        state.selectedIds.clear();
        state.lastSelectedId = null;
        render();
    });

    function toggleSelectImage(id, shiftKey = false) {
        const images = getImageItems();
        if (shiftKey && state.lastSelectedId && state.lastSelectedId !== id) {
            const start = images.findIndex((i) => i.id === state.lastSelectedId);
            const end = images.findIndex((i) => i.id === id);
            if (start !== -1 && end !== -1) {
                const [from, to] = start < end ? [start, end] : [end, start];
                for (let k = from; k <= to; k++) state.selectedIds.add(images[k].id);
                state.lastSelectedId = id;
                render();
                return;
            }
        }
        if (state.selectedIds.has(id)) {
            state.selectedIds.delete(id);
        } else {
            state.selectedIds.add(id);
        }
        state.lastSelectedId = id;
        render();
    }

    function rotateSelected(deltaDeg) {
        if (state.selectedIds.size === 0) return;
        let count = 0;
        state.items.forEach((item) => {
            if (item.type === 'image' && state.selectedIds.has(item.id)) {
                item.rotation = (((item.rotation + deltaDeg) % 360) + 360) % 360;
                count++;
            }
        });
        render();
        if (state.lightboxId && state.selectedIds.has(state.lightboxId)) updateLightbox();
        const label = deltaDeg === -90 ? '90° izquierda' : deltaDeg === 180 ? '180°' : '90° derecha';
        showToast(`Se rotaron ${count} foto(s) ${label}.`, 'success', 2600);
    }

    selectAllBtn?.addEventListener('click', () => {
        const images = getImageItems();
        if (images.length === 0) return;
        const allSelected = images.every((i) => state.selectedIds.has(i.id));
        if (allSelected) {
            state.selectedIds.clear();
        } else {
            images.forEach((i) => state.selectedIds.add(i.id));
        }
        render();
    });

    selectLandscapeBtn?.addEventListener('click', () => {
        const images = getImageItems();
        state.selectedIds.clear();
        images.forEach((i) => {
            if (!i.width || !i.height) return;
            const rotated90 = i.rotation === 90 || i.rotation === 270;
            const effW = rotated90 ? i.height : i.width;
            const effH = rotated90 ? i.width : i.height;
            if (effW > effH) state.selectedIds.add(i.id);
        });
        render();
        if (state.selectedIds.size === 0) {
            showToast('No hay fotos acostadas (horizontales) en este momento.', 'info', 2800);
        } else {
            showToast(`Seleccionadas ${state.selectedIds.size} foto(s) acostada(s). Elegí hacia qué lado rotarlas.`, 'success', 3200);
        }
    });

    batchLeftBtn?.addEventListener('click', () => rotateSelected(-90));
    batchRightBtn?.addEventListener('click', () => rotateSelected(90));
    batch180Btn?.addEventListener('click', () => rotateSelected(180));

    function moveItem(index, delta) {
        const target = index + delta;
        if (target < 0 || target >= state.items.length) return;
        const copy = [...state.items];
        const [moved] = copy.splice(index, 1);
        copy.splice(target, 0, moved);
        state.items = copy;
        render();
    }

    function rotateItem(id, deltaDeg = 90) {
        const item = state.items.find((i) => i.id === id);
        if (!item) return;
        item.rotation = (((item.rotation + deltaDeg) % 360) + 360) % 360;
        render();
        if (state.lightboxId === id) updateLightbox();
    }

    function removeItem(id) {
        const idx = state.items.findIndex((i) => i.id === id);
        if (idx === -1) return;
        const [removed] = state.items.splice(idx, 1);
        state.selectedIds.delete(id);
        if (removed.url) URL.revokeObjectURL(removed.url);
        render();
    }

    function render() {
        const total = state.items.length;
        const images = getImageItems();
        const imgCount = images.length;
        const noteCount = total - imgCount;
        const totalBytes = state.items.reduce((acc, i) => acc + (i.size || 0), 0);

        // Limpiar selección de IDs que ya no existan
        const validIds = new Set(images.map((i) => i.id));
        for (const id of Array.from(state.selectedIds)) {
            if (!validIds.has(id)) state.selectedIds.delete(id);
        }

        const selCount = state.selectedIds.size;
        const allSelected = imgCount > 0 && selCount === imgCount;

        toolbar.hidden = total === 0;
        if (batchBar) {
            batchBar.hidden = imgCount === 0;
            if (selectAllBtn) selectAllBtn.textContent = allSelected ? '☐ Quitar selección' : '☑ Seleccionar todas';
            if (selectedCountEl) selectedCountEl.textContent = `${selCount} sel.`;
            if (batchLeftBtn) batchLeftBtn.disabled = selCount === 0;
            if (batchRightBtn) batchRightBtn.disabled = selCount === 0;
            if (batch180Btn) batch180Btn.disabled = selCount === 0;
        }
        exportBtn.disabled = total === 0 || state.busy;
        statsEl.textContent = `${imgCount} imagen(es) · ${noteCount} nota(s) · Origen: ${formatBytes(totalBytes)}`;

        if (total === 0) {
            listEl.innerHTML = `
                <div class="empty-state">
                    <p>Todavía no cargaste imágenes ni notas.</p>
                    <small>Subí tus fotos o agregá una nota para reordenarlas, rotarlas y armar tu PDF.</small>
                </div>`;
            return;
        }

        listEl.innerHTML = '';
        state.items.forEach((item, idx) => {
            const card = document.createElement('article');
            const isSelected = item.type === 'image' && state.selectedIds.has(item.id);
            card.className = isSelected ? 'item-card item-card-selected' : 'item-card';

            if (item.type === 'image') {
                const dimBadge = item.width ? `<span class="badge">${item.width}×${item.height}px</span>` : '';
                const rotBadge = item.rotation ? `<span class="badge badge-blue">Rotada ${item.rotation}°</span>` : '';
                card.innerHTML = `
                    <div class="item-top">
                        <div class="item-select-wrap">
                            <span class="item-index">${idx + 1}</span>
                            <input type="checkbox" class="item-select-cb" data-act="select" ${isSelected ? 'checked' : ''} title="Seleccionar para rotar en lote (Shift+clic selecciona rango)" aria-label="Seleccionar ${escapeHtml(item.name)}">
                        </div>
                        <button type="button" class="thumb-box" data-act="zoom" title="Tocar para ampliar y revisar orientación" aria-label="Ampliar ${escapeHtml(item.name)}">
                            <img src="${item.url}" alt="${escapeHtml(item.name)}" style="transform: rotate(${item.rotation}deg);">
                            <span class="thumb-zoom-hint" aria-hidden="true">🔍</span>
                        </button>
                        <div class="item-meta">
                            <p class="item-title">${escapeHtml(item.name)}</p>
                            <div class="badges-row">
                                <span class="badge badge-blue">Imagen</span>
                                <span class="badge">${formatBytes(item.size)}</span>
                                ${dimBadge}
                                ${rotBadge}
                            </div>
                        </div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="action-btn" data-act="up" ${idx === 0 ? 'disabled' : ''} title="Subir orden">↑</button>
                        <button type="button" class="action-btn" data-act="down" ${idx === total - 1 ? 'disabled' : ''} title="Bajar orden">↓</button>
                        <button type="button" class="action-btn" data-act="rot-left" title="Rotar 90° a la izquierda">↺ 90° Izq</button>
                        <button type="button" class="action-btn" data-act="rot-right" title="Rotar 90° a la derecha">↻ 90° Der</button>
                        <button type="button" class="action-btn" data-act="rot-180" title="Dar vuelta 180°">⇅ 180°</button>
                        <button type="button" class="action-btn action-btn-danger" data-act="delete" title="Eliminar">🗑</button>
                    </div>
                `;
            } else {
                card.innerHTML = `
                    <div class="item-top">
                        <span class="item-index">${idx + 1}</span>
                        <div class="note-inputs">
                            <input type="text" data-note-heading placeholder="Subtítulo opcional de la nota" value="${escapeHtml(item.heading)}">
                            <textarea rows="3" data-note-content placeholder="Escribí acá tus notas, conclusiones, consignas o referencias...">${escapeHtml(item.content)}</textarea>
                        </div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="action-btn" data-act="up" ${idx === 0 ? 'disabled' : ''}>↑ Subir</button>
                        <button type="button" class="action-btn" data-act="down" ${idx === total - 1 ? 'disabled' : ''}>↓ Bajar</button>
                        <button type="button" class="action-btn action-btn-danger" data-act="delete">🗑 Eliminar</button>
                    </div>
                `;

                const headingInput = card.querySelector('[data-note-heading]');
                const contentInput = card.querySelector('[data-note-content]');
                headingInput.addEventListener('input', (e) => { item.heading = e.target.value; });
                contentInput.addEventListener('input', (e) => { item.content = e.target.value; });
            }

            card.querySelector('[data-act="select"]')?.addEventListener('click', (e) => toggleSelectImage(item.id, e.shiftKey));
            card.querySelector('[data-act="zoom"]')?.addEventListener('click', () => openLightbox(item.id));
            card.querySelector('[data-act="up"]')?.addEventListener('click', () => moveItem(idx, -1));
            card.querySelector('[data-act="down"]')?.addEventListener('click', () => moveItem(idx, 1));
            card.querySelector('[data-act="rot-left"]')?.addEventListener('click', () => rotateItem(item.id, -90));
            card.querySelector('[data-act="rot-right"]')?.addEventListener('click', () => rotateItem(item.id, 90));
            card.querySelector('[data-act="rot-180"]')?.addEventListener('click', () => rotateItem(item.id, 180));
            card.querySelector('[data-act="delete"]')?.addEventListener('click', () => removeItem(item.id));

            listEl.appendChild(card);
        });
    }

    function setProgress(visible, pct = 0, text = '') {
        progressWrap.hidden = !visible;
        progressPct.textContent = `${Math.round(pct)}%`;
        progressBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
        if (text) progressText.textContent = text;
    }

    // Compresión inteligente vía Canvas → JPEG con soporte de rotación 90°/180°/270°
    function compressImageToJpeg(file, rotationDeg, profile) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                try {
                    const origW = img.naturalWidth || img.width;
                    const origH = img.naturalHeight || img.height;
                    const maxDim = profile.maxDim;
                    const scale = Math.min(1, maxDim / Math.max(origW, origH));
                    const drawW = Math.max(1, Math.round(origW * scale));
                    const drawH = Math.max(1, Math.round(origH * scale));

                    const rotated90 = rotationDeg === 90 || rotationDeg === 270;
                    const canvas = document.createElement('canvas');
                    canvas.width = rotated90 ? drawH : drawW;
                    canvas.height = rotated90 ? drawW : drawH;

                    const ctx = canvas.getContext('2d');
                    // Fondo blanco para PNG/WEBP con transparencia
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);

                    ctx.save();
                    ctx.translate(canvas.width / 2, canvas.height / 2);
                    ctx.rotate((rotationDeg * Math.PI) / 180);
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
                    ctx.restore();

                    const dataUrl = canvas.toDataURL('image/jpeg', profile.quality);
                    URL.revokeObjectURL(url);
                    resolve({ dataUrl, width: canvas.width, height: canvas.height });
                } catch (err) {
                    URL.revokeObjectURL(url);
                    reject(err);
                }
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error(`No se pudo leer la imagen "${file.name}".`));
            };
            img.src = url;
        });
    }

    function drawWrappedText(doc, heading, content, startY, margin, contentWidth, pageHeight) {
        let y = startY;
        const bottomLimit = pageHeight - margin;

        if (heading && heading.trim()) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(13);
            doc.setTextColor(30, 58, 138);
            const hLines = doc.splitTextToSize(heading.trim(), contentWidth);
            if (y + hLines.length * 6.5 > bottomLimit) {
                doc.addPage('a4', 'p');
                y = margin;
            }
            doc.text(hLines, margin, y);
            y += hLines.length * 6.5 + 2;
        }

        if (content && content.trim()) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(11);
            doc.setTextColor(30, 41, 59);
            const lines = doc.splitTextToSize(content.trim(), contentWidth);
            const lineH = 5.8;
            for (const line of lines) {
                if (y + lineH > bottomLimit) {
                    doc.addPage('a4', 'p');
                    y = margin;
                }
                doc.text(line, margin, y);
                y += lineH;
            }
            y += 6;
        }
        return y;
    }

    exportBtn.addEventListener('click', async () => {
        if (!window.jspdf || !window.jspdf.jsPDF) {
            showToast('El motor PDF todavía está cargando. Esperá un instante y reintentá.', 'warn');
            return;
        }
        if (state.items.length === 0 || state.busy) return;

        state.busy = true;
        exportBtn.disabled = true;
        setProgress(true, 2, 'Preparando documento PDF…');

        try {
            const { jsPDF } = window.jspdf;
            const profile = QUALITY_PROFILES[state.quality];
            const title = (titleInput.value || 'Documento Araí').trim();
            const includeHeader = headerCheck.checked;
            const dateStr = new Date().toLocaleString('es-AR');

            let doc;
            if (state.layout === 'single') {
                // Modo 1 imagen por página (auto-orientación por página)
                let firstPageCreated = false;
                const margin = 12;

                if (includeHeader) {
                    doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
                    firstPageCreated = true;
                    doc.setFillColor(15, 23, 42);
                    doc.rect(0, 0, 210, 38, 'F');
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(20);
                    doc.setTextColor(255, 255, 255);
                    doc.text(doc.splitTextToSize(title, 180), 15, 19);
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(9.5);
                    doc.setTextColor(148, 163, 184);
                    doc.text(`Generado con Araí Master Suite · ${dateStr} · ${profile.label}`, 15, 32);

                    doc.setTextColor(51, 65, 85);
                    doc.setFontSize(11);
                    const imgs = state.items.filter((i) => i.type === 'image').length;
                    const notes = state.items.length - imgs;
                    doc.text(`Contenido: ${imgs} imagen(es) y ${notes} bloque(s) de nota.`, 15, 52);
                }

                for (let i = 0; i < state.items.length; i++) {
                    const item = state.items[i];
                    const pct = 5 + ((i + 1) / state.items.length) * 88;
                    setProgress(true, pct, `Procesando elemento ${i + 1} de ${state.items.length}…`);
                    await nextFrame();

                    if (item.type === 'image') {
                        const processed = await compressImageToJpeg(item.file, item.rotation, profile);
                        const orient = processed.width > processed.height ? 'l' : 'p';
                        if (!firstPageCreated) {
                            doc = new jsPDF({ orientation: orient, unit: 'mm', format: 'a4', compress: true });
                            firstPageCreated = true;
                        } else {
                            doc.addPage('a4', orient);
                        }

                        const pageW = doc.internal.pageSize.getWidth();
                        const pageH = doc.internal.pageSize.getHeight();
                        const availW = pageW - margin * 2;
                        const availH = pageH - margin * 2 - 6;

                        const ratio = Math.min(availW / processed.width, availH / processed.height);
                        const drawW = processed.width * ratio;
                        const drawH = processed.height * ratio;
                        const x = (pageW - drawW) / 2;
                        const y = (pageH - drawH - 4) / 2;

                        doc.addImage(processed.dataUrl, 'JPEG', x, y, drawW, drawH, undefined, 'FAST');

                        doc.setFont('helvetica', 'normal');
                        doc.setFontSize(8);
                        doc.setTextColor(120, 130, 145);
                        doc.text(`${i + 1} / ${state.items.length} · ${item.name}`, margin, pageH - 5);
                    } else {
                        if (!firstPageCreated) {
                            doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
                            firstPageCreated = true;
                        } else {
                            doc.addPage('a4', 'p');
                        }
                        drawWrappedText(doc, item.heading, item.content, 20, 16, 178, 297);
                    }
                }
            } else {
                // Modo Reporte continuo con notas
                doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
                const margin = 15;
                const pageW = 210;
                const pageH = 297;
                const contentW = pageW - margin * 2;
                let y = margin;

                if (includeHeader) {
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(19);
                    doc.setTextColor(37, 99, 235);
                    const tLines = doc.splitTextToSize(title, contentW);
                    doc.text(tLines, margin, y + 4);
                    y += tLines.length * 8 + 4;

                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(9);
                    doc.setTextColor(100, 116, 139);
                    doc.text(`Araí Master Suite · ${dateStr} · ${profile.label}`, margin, y);
                    y += 5;

                    doc.setDrawColor(203, 213, 225);
                    doc.line(margin, y, pageW - margin, y);
                    y += 8;
                }

                for (let i = 0; i < state.items.length; i++) {
                    const item = state.items[i];
                    const pct = 5 + ((i + 1) / state.items.length) * 88;
                    setProgress(true, pct, `Procesando elemento ${i + 1} de ${state.items.length}…`);
                    await nextFrame();

                    if (item.type === 'text') {
                        y = drawWrappedText(doc, item.heading, item.content, y, margin, contentW, pageH);
                    } else {
                        const processed = await compressImageToJpeg(item.file, item.rotation, profile);
                        const maxImgH = pageH - margin * 2 - 6;
                        let drawW = contentW;
                        let drawH = (processed.height * drawW) / processed.width;
                        if (drawH > maxImgH) {
                            drawH = maxImgH;
                            drawW = (processed.width * drawH) / processed.height;
                        }
                        if (y + drawH > pageH - margin) {
                            doc.addPage('a4', 'p');
                            y = margin;
                        }
                        const x = margin + (contentW - drawW) / 2;
                        doc.addImage(processed.dataUrl, 'JPEG', x, y, drawW, drawH, undefined, 'FAST');
                        y += drawH + 8;
                    }
                }
            }

            setProgress(true, 98, 'Empaquetando archivo PDF…');
            await nextFrame();

            const blob = doc.output('blob');
            const outName = `${sanitizeFilename(title, 'Documento_Arai')}.pdf`;
            triggerDownload(blob, outName);
            setProgress(true, 100, '¡PDF listo!');
            showToast(`PDF generado: ${outName} (${formatBytes(blob.size)})`, 'success', 5500);
        } catch (err) {
            console.error(err);
            showToast(`Error al generar el PDF: ${err.message || err}`, 'error', 6000);
        } finally {
            state.busy = false;
            exportBtn.disabled = state.items.length === 0;
            setTimeout(() => setProgress(false), 1200);
        }
    });

    render();
}
