// Araí Master Suite 2.0 — Entrypoint y Orquestación
import { initPdfStudio } from './pdf-studio.js';
import { initAudioStudio } from './audio-studio.js';
import { initDataStudio } from './data-studio.js';

function initTheme() {
    const saved = localStorage.getItem('arai_suite_theme');
    const initial = saved === 'light' || saved === 'dark' ? saved : 'dark';
    document.documentElement.setAttribute('data-theme', initial);

    const toggle = document.getElementById('themeToggle');
    toggle?.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme');
        const next = current === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('arai_suite_theme', next);
    });
}

function initNavigation() {
    const navButtons = document.querySelectorAll('[data-tab]');
    const panels = {
        pdf: document.getElementById('panel-pdf'),
        audio: document.getElementById('panel-audio'),
        data: document.getElementById('panel-data'),
    };

    function activateTab(tabId) {
        if (!panels[tabId]) return;
        Object.entries(panels).forEach(([id, el]) => {
            el.classList.toggle('active', id === tabId);
        });
        navButtons.forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.tab === tabId);
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    navButtons.forEach((btn) => {
        btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    });

    // Soporte para abrir directo un módulo vía hash (#pdf, #audio, #data)
    const hash = window.location.hash.replace('#', '');
    if (panels[hash]) activateTab(hash);
}

function monitorEngines() {
    const pills = {
        pdf: document.querySelector('[data-engine="pdf"]'),
        audio: document.querySelector('[data-engine="audio"]'),
        doc: document.querySelector('[data-engine="doc"]'),
    };
    const dot = document.getElementById('enginesDot');
    let timer = null;

    const check = () => {
        const readyPdf = Boolean(window.jspdf && window.jspdf.jsPDF);
        const readyAudio = Boolean(window.lamejs && window.lamejs.Mp3Encoder);
        const readyDoc = Boolean(window.docx && window.docx.Document);

        if (pills.pdf) {
            pills.pdf.textContent = readyPdf ? 'PDF ✓' : 'PDF …';
            pills.pdf.classList.toggle('ready', readyPdf);
        }
        if (pills.audio) {
            pills.audio.textContent = readyAudio ? 'MP3 ✓' : 'MP3 …';
            pills.audio.classList.toggle('ready', readyAudio);
        }
        if (pills.doc) {
            pills.doc.textContent = readyDoc ? 'DOCX ✓' : 'DOCX …';
            pills.doc.classList.toggle('ready', readyDoc);
        }

        const allReady = readyPdf && readyAudio && readyDoc;
        if (dot) dot.classList.toggle('ok', allReady);

        if (allReady && timer !== null) {
            clearInterval(timer);
            timer = null;
        }
        return allReady;
    };

    if (!check()) {
        timer = setInterval(check, 500);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    initNavigation();
    monitorEngines();
    initPdfStudio();
    initAudioStudio();
    initDataStudio();
});
