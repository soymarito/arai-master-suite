// Módulo 3: Datos / Tablas (CSV / TSV / Excel pegado) → Documento Word (.docx)
import {
    uid,
    sanitizeFilename,
    escapeHtml,
    triggerDownload,
    showToast,
    bindDropzone,
} from './utils.js';

// Parser RFC-4180 tolerante a coma, punto y coma y tabulaciones (Excel / Google Sheets)
export function parseDelimitedTable(rawText) {
    const clean = (rawText || '').replace(/^\uFEFF/, '').trim();
    if (!clean) return [];

    // Detectar delimitador mirando las primeras líneas fuera de comillas
    const sampleLine = clean.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
    const counts = {
        '\t': (sampleLine.match(/\t/g) || []).length,
        ';': (sampleLine.match(/;/g) || []).length,
        ',': (sampleLine.match(/,/g) || []).length,
    };
    let delimiter = ',';
    if (counts['\t'] > 0 && counts['\t'] >= counts[';'] && counts['\t'] >= counts[',']) delimiter = '\t';
    else if (counts[';'] > counts[',']) delimiter = ';';

    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
        const ch = clean[i];
        const next = clean[i + 1];

        if (inQuotes) {
            if (ch === '"' && next === '"') {
                cell += '"';
                i++;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                cell += ch;
            }
        } else {
            if (ch === '"') {
                inQuotes = true;
            } else if (ch === delimiter) {
                row.push(cell.trim());
                cell = '';
            } else if (ch === '\r' && next === '\n') {
                row.push(cell.trim());
                rows.push(row);
                row = [];
                cell = '';
                i++;
            } else if (ch === '\n' || ch === '\r') {
                row.push(cell.trim());
                rows.push(row);
                row = [];
                cell = '';
            } else {
                cell += ch;
            }
        }
    }
    row.push(cell.trim());
    rows.push(row);

    // Filtrar filas completamente vacías y normalizar cantidad de columnas
    const nonEmpty = rows.filter((r) => r.some((c) => c.length > 0));
    if (nonEmpty.length === 0) return [];

    const maxCols = Math.max(...nonEmpty.map((r) => r.length));
    return nonEmpty.map((r) => {
        const padded = r.slice(0, maxCols);
        while (padded.length < maxCols) padded.push('');
        return padded;
    });
}

export function initDataStudio() {
    const state = {
        tables: [], // { id, name, rows: string[][], cols: number }
        busy: false,
    };

    const prefixInput = document.getElementById('dataDocPrefix');
    const hasHeaderCheck = document.getElementById('dataHasHeader');
    const fileInput = document.getElementById('dataFileInput');
    const dropzone = document.getElementById('dataDropzone');
    const pasteNameInput = document.getElementById('dataPasteName');
    const pasteTextInput = document.getElementById('dataPasteText');
    const addPastedBtn = document.getElementById('dataAddPastedBtn');
    const toolbar = document.getElementById('dataToolbar');
    const statsEl = document.getElementById('dataStats');
    const clearBtn = document.getElementById('dataClearBtn');
    const listEl = document.getElementById('dataItemsList');
    const exportAllBtn = document.getElementById('dataExportAllBtn');

    // Subtabs (archivo vs pegar)
    document.querySelectorAll('[data-data-input]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const target = btn.dataset.dataInput;
            document.querySelectorAll('[data-data-input]').forEach((b) => b.classList.toggle('active', b === btn));
            document.getElementById('dataInputFile').classList.toggle('active', target === 'file');
            document.getElementById('dataInputPaste').classList.toggle('active', target === 'paste');
        });
    });

    function addTableFromText(name, rawText) {
        const rows = parseDelimitedTable(rawText);
        if (rows.length === 0) {
            showToast(`No se encontraron datos válidos en "${name}".`, 'warn');
            return false;
        }
        state.tables.push({
            id: uid(),
            name: name.replace(/\.(csv|tsv|txt)$/i, ''),
            rows,
            cols: rows[0].length,
        });
        render();
        return true;
    }

    function handleFiles(files) {
        const valid = files.filter((f) => /\.(csv|tsv|txt)$/i.test(f.name) || f.type.startsWith('text/'));
        if (valid.length === 0) {
            showToast('Seleccioná archivos .CSV, .TSV o .TXT.', 'warn');
            return;
        }
        let loaded = 0;
        valid.forEach((file) => {
            const reader = new FileReader();
            reader.onload = (ev) => {
                if (addTableFromText(file.name, String(ev.target.result || ''))) {
                    loaded++;
                    if (loaded === valid.length) {
                        showToast(`Se cargaron ${loaded} tabla(s) listas para Word.`, 'success');
                    }
                }
            };
            reader.readAsText(file, 'UTF-8');
        });
    }

    fileInput.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length) handleFiles(files);
        fileInput.value = '';
    });

    bindDropzone(dropzone, handleFiles);

    addPastedBtn.addEventListener('click', () => {
        const name = (pasteNameInput.value || `Tabla_${state.tables.length + 1}`).trim();
        const text = pasteTextInput.value;
        if (!text.trim()) {
            showToast('Pegá primero las celdas o el contenido CSV en el recuadro.', 'warn');
            return;
        }
        if (addTableFromText(name, text)) {
            pasteTextInput.value = '';
            pasteNameInput.value = `Tabla_${state.tables.length + 1}`;
            showToast(`Tabla "${name}" agregada a la cola.`, 'success');
        }
    });

    clearBtn.addEventListener('click', () => {
        state.tables = [];
        render();
    });

    function removeTable(id) {
        state.tables = state.tables.filter((t) => t.id !== id);
        render();
    }

    async function convertOne(tableItem) {
        if (!window.docx) {
            showToast('El motor Word (.docx) todavía está cargando. Esperá un instante.', 'warn');
            return;
        }

        const {
            Document,
            Packer,
            Paragraph,
            Table,
            TableRow,
            TableCell,
            TextRun,
            WidthType,
            AlignmentType,
            ShadingType,
            BorderStyle,
        } = window.docx;

        const useHeader = hasHeaderCheck.checked;
        const subtitle = (prefixInput.value || '').trim();
        const dateStr = new Date().toLocaleDateString('es-AR');

        const borderSpec = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };
        const cellBorders = { top: borderSpec, bottom: borderSpec, left: borderSpec, right: borderSpec };

        const docRows = tableItem.rows.map((rowArr, rIdx) => {
            const isHeader = useHeader && rIdx === 0;
            const isZebra = !isHeader && rIdx % 2 === 0;

            return new TableRow({
                tableHeader: isHeader,
                children: rowArr.map(
                    (cellText) =>
                        new TableCell({
                            borders: cellBorders,
                            shading: isHeader
                                ? { fill: '1E3A8A', type: ShadingType.CLEAR, color: 'auto' }
                                : isZebra
                                  ? { fill: 'F8FAFC', type: ShadingType.CLEAR, color: 'auto' }
                                  : undefined,
                            margins: { top: 90, bottom: 90, left: 110, right: 110 },
                            children: [
                                new Paragraph({
                                    alignment: isHeader ? AlignmentType.CENTER : AlignmentType.LEFT,
                                    children: [
                                        new TextRun({
                                            text: cellText,
                                            bold: isHeader,
                                            color: isHeader ? 'FFFFFF' : '1E293B',
                                            size: isHeader ? 19 : 18,
                                            font: 'Calibri',
                                        }),
                                    ],
                                }),
                            ],
                        })
                ),
            });
        });

        const children = [
            new Paragraph({
                spacing: { after: 120 },
                children: [
                    new TextRun({
                        text: tableItem.name.toUpperCase(),
                        bold: true,
                        size: 30,
                        color: '0F172A',
                        font: 'Calibri',
                    }),
                ],
            }),
            new Paragraph({
                spacing: { after: 240 },
                children: [
                    new TextRun({
                        text: `${subtitle ? `${subtitle} · ` : ''}Fecha: ${dateStr} · ${tableItem.rows.length} filas × ${tableItem.cols} columnas`,
                        italics: true,
                        size: 18,
                        color: '64748B',
                        font: 'Calibri',
                    }),
                ],
            }),
            new Table({
                width: { size: 100, type: WidthType.PERCENTAGE },
                rows: docRows,
            }),
        ];

        const doc = new Document({
            sections: [{ children }],
        });

        const blob = await Packer.toBlob(doc);
        const filename = `${sanitizeFilename(tableItem.name, 'Tabla_Arai')}.docx`;
        triggerDownload(blob, filename);
        return filename;
    }

    exportAllBtn.addEventListener('click', async () => {
        if (state.tables.length === 0 || state.busy) return;
        state.busy = true;
        exportAllBtn.disabled = true;

        try {
            for (let i = 0; i < state.tables.length; i++) {
                await convertOne(state.tables[i]);
                if (i < state.tables.length - 1) {
                    await new Promise((r) => setTimeout(r, 320));
                }
            }
            showToast(`Se generaron ${state.tables.length} documento(s) Word (.docx).`, 'success', 4500);
        } catch (err) {
            console.error(err);
            showToast(`Error al generar el documento Word: ${err.message || err}`, 'error', 5500);
        } finally {
            state.busy = false;
            exportAllBtn.disabled = state.tables.length === 0;
        }
    });

    function render() {
        const total = state.tables.length;
        toolbar.hidden = total === 0;
        exportAllBtn.disabled = total === 0 || state.busy;
        statsEl.textContent = `${total} tabla(s) en cola`;

        if (total === 0) {
            listEl.innerHTML = `
                <div class="empty-state">
                    <p>Todavía no cargaste ninguna tabla.</p>
                    <small>Subí uno o más archivos <code>.csv</code> o pegá una tabla directa desde Excel o Google Sheets.</small>
                </div>`;
            return;
        }

        listEl.innerHTML = '';
        state.tables.forEach((tbl, idx) => {
            const previewRows = tbl.rows.slice(0, 5);
            const useHeader = hasHeaderCheck.checked;
            const tableHtml = `
                <div class="table-preview-wrap">
                    <table class="table-preview">
                        ${previewRows
                            .map((r, rIdx) => {
                                const tag = useHeader && rIdx === 0 ? 'th' : 'td';
                                return `<tr>${r.map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join('')}</tr>`;
                            })
                            .join('')}
                    </table>
                </div>`;

            const moreNote = tbl.rows.length > 5 ? `<small class="muted-sm">Mostrando primeras 5 de ${tbl.rows.length} filas.</small>` : '';

            const card = document.createElement('article');
            card.className = 'item-card';
            card.innerHTML = `
                <div class="item-top">
                    <span class="item-index">${idx + 1}</span>
                    <div class="item-meta">
                        <p class="item-title">${escapeHtml(tbl.name)}</p>
                        <div class="badges-row">
                            <span class="badge badge-ok">${tbl.rows.length} filas × ${tbl.cols} columnas</span>
                        </div>
                    </div>
                </div>
                ${tableHtml}
                ${moreNote}
                <div class="item-actions">
                    <button type="button" class="action-btn action-btn-primary" data-act="download">⬇ Bajar .docx</button>
                    <button type="button" class="action-btn action-btn-danger" data-act="delete">🗑 Eliminar</button>
                </div>
            `;

            card.querySelector('[data-act="download"]').addEventListener('click', async () => {
                try {
                    const fn = await convertOne(tbl);
                    if (fn) showToast(`Descargado: ${fn}`, 'success');
                } catch (err) {
                    showToast(`Error al convertir "${tbl.name}": ${err.message}`, 'error');
                }
            });
            card.querySelector('[data-act="delete"]').addEventListener('click', () => removeTable(tbl.id));
            listEl.appendChild(card);
        });
    }

    hasHeaderCheck.addEventListener('change', render);
    render();
}
