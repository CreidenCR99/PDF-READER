// Configurar el worker de PDF.js
const pdfjsLib = window['pdfjs-dist/build/pdf'];
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';

// Variables de estado
let pdfDoc = null;
let originalPdfBytes = null; 
let pageNum = 1;
let scale = 1.2;

// Estado de herramientas
let currentTool = 'cursor'; // cursor, text, draw, highlight
let currentColor = '#000000';
let currentFontSize = 16; 
let currentBrushSize = 2;
let isBold = false;
let isItalic = false;

// Estructura para guardar anotaciones: annotations[numero_pagina] = [ {type: 'text'|'path', ...} ]
let annotations = {};
let pageRotations = {};
const mainView = document.getElementById('main-view');

let selectedAnnotationElement = null;
let dragInfo = {
    isDragging: false,
    isDown: false,
    startX: 0,
    startY: 0,
    element: null
};

// --- INICIALIZACIÓN ---

// 1. CARGAR EL PDF
document.getElementById('file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // Mostrar barra de progreso
    const progressContainer = document.getElementById('progress-container');
    const progressBar = document.getElementById('progress-bar');
    progressContainer.classList.remove('hidden');
    progressBar.style.width = '0%';

    // Sugerir nombre de archivo
    document.getElementById('filename-input').value = file.name.replace('.pdf', '') + '_editado';

    // Usar FileReader para obtener progreso
    const reader = new FileReader();
    
    reader.onprogress = (event) => {
        if (event.lengthComputable) {
            const percent = (event.loaded / event.total) * 100;
            progressBar.style.width = `${percent}%`;
        }
    };

    reader.onload = async (event) => {
        originalPdfBytes = event.target.result;
        
        // Cargar en PDF.js (visualización)
        const loadingTask = pdfjsLib.getDocument({ data: originalPdfBytes });
        pdfDoc = await loadingTask.promise;

        document.getElementById('page-count').textContent = pdfDoc.numPages;
        document.getElementById('page-num').max = pdfDoc.numPages;

        pageNum = 1;
        annotations = {}; // Resetear anotaciones al abrir archivo nuevo
        pageRotations = {}; // Resetear rotaciones
        await setupPages();

        // Ocultar barra de progreso
        progressContainer.classList.add('hidden');
    };

    reader.readAsArrayBuffer(file);
});

// 5. GUARDAR Y DESCARGAR PDF MODIFICADO
document.getElementById('save-btn').addEventListener('click', async () => {
    if (!originalPdfBytes) return alert("Primero abre un documento PDF.");

    saveAllAnnotations(); // Asegurar que todas las anotaciones están guardadas
    const { PDFDocument, rgb, StandardFonts } = PDFLib;

    // Cargar el documento original para modificarlo
    const pdfDocToSave = await PDFDocument.load(originalPdfBytes);
    const pages = pdfDocToSave.getPages();

    // Cargar fuentes estándar una sola vez para mejorar el rendimiento
    const fontCache = {
        helvetica: await pdfDocToSave.embedFont(StandardFonts.Helvetica),
        helveticaBold: await pdfDocToSave.embedFont(StandardFonts.HelveticaBold),
        helveticaOblique: await pdfDocToSave.embedFont(StandardFonts.HelveticaOblique),
        helveticaBoldOblique: await pdfDocToSave.embedFont(StandardFonts.HelveticaBoldOblique)
    };

    // Dibujar las anotaciones guardadas
    for (let pNum in annotations) {
        const pageIndex = parseInt(pNum) - 1;
        if (pageIndex < 0 || pageIndex >= pages.length) continue;

        const page = pages[pageIndex];
        const { width, height } = page.getSize();
        const anns = annotations[pNum];

        for (const ann of anns) {
            if (ann.type === 'text') {
                const fontSize = ann.styles.fontSize;
                const x = ann.relX * width;
                // Ajuste aproximado para la posición Y (pdf-lib usa bottom-left, HTML usa top-left)
                const y = height - (ann.relY * height) - (fontSize * 0.35); 

                // Seleccionar fuente
                let font = fontCache.helvetica;
                if (ann.styles.bold && ann.styles.italic) font = fontCache.helveticaBoldOblique;
                else if (ann.styles.bold) font = fontCache.helveticaBold;
                else if (ann.styles.italic) font = fontCache.helveticaOblique;

                const color = parseColor(ann.styles.color, rgb);

                page.drawText(ann.text, {
                    x: x,
                    y: y,
                    size: fontSize,
                    font: font,
                    color: color,
                    maxWidth: ann.styles.width ? (ann.styles.width * width) : undefined
                });
            } else if (ann.type === 'path') {
                // Dibujar trazos
                if (ann.points.length > 0) {
                    const color = parseColor(ann.color, rgb);
                    const thickness = Number(ann.width) || 2;
                    const opacity = (ann.opacity !== undefined) ? Number(ann.opacity) : 1;
                    const lineCap = PDFLib.LineCapStyle ? PDFLib.LineCapStyle.Round : undefined;
                    
                    if (ann.points.length === 1) {
                        const p = ann.points[0];
                        page.drawLine({
                            start: { x: p.x * width, y: height - (p.y * height) },
                            end: { x: p.x * width + 0.1, y: height - (p.y * height) },
                            thickness, color, opacity, lineCap
                        });
                    } else {
                        for (let i = 0; i < ann.points.length - 1; i++) {
                            const p1 = ann.points[i];
                            const p2 = ann.points[i+1];
                            page.drawLine({
                                start: { x: p1.x * width, y: height - (p1.y * height) },
                                end: { x: p2.x * width, y: height - (p2.y * height) },
                                thickness, color, opacity, lineCap
                            });
                        }
                    }
                }
            }
        }
    }

    // Aplicar rotaciones de página guardadas
    for (const pNum in pageRotations) {
        const pageIndex = parseInt(pNum) - 1;
        if (pages[pageIndex] && pageRotations[pNum] !== 0) {
            pages[pageIndex].setRotation(PDFLib.degrees(pageRotations[pNum]));
        }
    }

    // Serializar y forzar la descarga
    const pdfBytes = await pdfDocToSave.save();
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);

    let filename = document.getElementById('filename-input').value;
    if (!filename.toLowerCase().endsWith('.pdf')) filename += '.pdf';

    link.download = filename;
    link.click();
});

// --- TRADUCTOR ---
const translateBtn = document.getElementById('translate-btn');
const translateSidebar = document.getElementById('translate-sidebar');
const closeTranslateSidebarBtn = document.getElementById('close-translate-sidebar');
const sourceTextarea = document.getElementById('source-text');
const translationOutput = document.getElementById('translation-output');
const translateActionBtn = document.getElementById('translate-action-btn');
const sourceLangSelect = document.getElementById('source-lang');
const targetLangSelect = document.getElementById('target-lang');

// Abrir el panel de traducción
translateBtn.addEventListener('click', () => {
    translateSidebar.classList.toggle('show');
    // Si se abre, intentar obtener el texto seleccionado
    if (translateSidebar.classList.contains('show')) {
        const selectedText = window.getSelection().toString();
        if (selectedText.trim() !== "") {
            sourceTextarea.value = selectedText;
        }
    }
});

// Cerrar el panel de traducción
closeTranslateSidebarBtn.addEventListener('click', () => {
    translateSidebar.classList.remove('show');
});

// Actualizar el textarea si se selecciona texto mientras el panel está abierto
document.addEventListener('mouseup', () => {
    if (translateSidebar.classList.contains('show')) {
        const selectedText = window.getSelection().toString();
        // Solo actualiza si hay texto seleccionado, para no borrar lo que el usuario haya escrito manualmente
        if (selectedText.trim() !== "") {
            sourceTextarea.value = selectedText;
        }
    }
});

// Ejecutar la traducción
translateActionBtn.addEventListener('click', async () => {
    const text = sourceTextarea.value;
    const sourceLang = sourceLangSelect.value;
    const targetLang = targetLangSelect.value;

    if (text.trim() === "") {
        translationOutput.innerText = "Por favor, introduce texto para traducir.";
        return;
    }

    translationOutput.innerHTML = "Traduciendo...";

    try {
        const src = sourceLang === 'auto' ? 'en' : sourceLang; 

        // 1. Petición a LibreTranslate (API solicitada)
        const librePromise = fetch("https://libretranslate.de/translate", {
            method: "POST",
            body: JSON.stringify({ q: text, source: sourceLang, target: targetLang, format: "text" }),
            headers: { "Content-Type": "application/json" }
        }).then(r => {
            if (!r.ok) throw new Error(r.statusText);
            return r.json();
        }).catch(e => null);

        // 2. Petición a MyMemory (Para obtener alternativas)
        const memoryPromise = fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${src}|${targetLang}`)
            .then(r => r.json())
            .catch(e => null);

        // Esperar ambas respuestas
        const [libreData, memoryData] = await Promise.all([librePromise, memoryPromise]);

        let mainText = "";
        let alternatives = [];

        // Determinar traducción principal (Prioridad: LibreTranslate -> MyMemory)
        if (libreData && libreData.translatedText) {
            mainText = libreData.translatedText;
        } else if (memoryData && memoryData.responseData && memoryData.responseData.translatedText) {
            mainText = memoryData.responseData.translatedText;
        } else {
            throw new Error("No se pudo obtener respuesta de los servicios de traducción.");
        }

        // Extraer alternativas de MyMemory
        if (memoryData && memoryData.matches) {
            alternatives = memoryData.matches
                .map(m => m.translation)
                .filter(t => t && t.toLowerCase() !== mainText.toLowerCase()); // Evitar duplicar la principal
            alternatives = [...new Set(alternatives)]; // Eliminar duplicados exactos
        }

        // Construir HTML de salida
        let html = `<div style="margin-bottom: 10px;"><strong>Traducción:</strong><br>${mainText}</div>`;
        
        if (alternatives.length > 0) {
            html += `<div style="border-top: 1px solid var(--border-color); padding-top: 8px;"><strong>Alternativas:</strong><ul style="margin: 5px 0 0 20px; padding: 0;">`;
            alternatives.forEach(alt => {
                html += `<li style="margin-bottom: 4px;">${alt}</li>`;
            });
            html += `</ul></div>`;
        }

        translationOutput.innerHTML = html;

    } catch (error) {
        translationOutput.innerText = `Error: ${error.message}`;
    }
});

// Atajos de teclado
document.addEventListener('keydown', (e) => {
    // Borrar anotación seleccionada con Supr o Backspace
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnotationElement) {
        // Solo borrar si no se está editando el texto (contentEditable false)
        if (!selectedAnnotationElement.isContentEditable) {
            e.preventDefault();
            selectedAnnotationElement.remove();
            selectedAnnotationElement = null;
            saveAllAnnotations();
        }
    }

    if (e.ctrlKey) {
        switch(e.key) {
            case '1': document.getElementById('cursor-tool').click(); break;
            case '2': document.getElementById('text-tool').click(); break;
            case '3': document.getElementById('draw-tool').click(); break;
            case '4': document.getElementById('highlight-tool').click(); break;
            case '5': document.getElementById('eraser-tool').click(); break;
            case '+': 
                e.preventDefault(); document.getElementById('zoom-in').click(); break;
            case '-': 
                e.preventDefault(); document.getElementById('zoom-out').click(); break;
            case 's':
            case 'S':
                e.preventDefault(); document.getElementById('save-btn').click(); break;
        }
    }
});

// Función auxiliar para convertir colores CSS a pdf-lib RGB
function parseColor(colorStr, rgbFunc) {
    if (!colorStr) return rgbFunc(0, 0, 0); // Color por defecto si no hay
    // Si es hex
    if (colorStr.startsWith('#')) {
        const r = parseInt(colorStr.slice(1, 3), 16) / 255;
        const g = parseInt(colorStr.slice(3, 5), 16) / 255;
        const b = parseInt(colorStr.slice(5, 7), 16) / 255;
        return rgbFunc(r, g, b);
    }
    // Si es rgb(r, g, b)
    const match = colorStr.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
    if (match) {
        return rgbFunc(parseInt(match[1])/255, parseInt(match[2])/255, parseInt(match[3])/255);
    }
    return rgbFunc(0, 0, 0);
}

// --- EVENTOS DE ZOOM OPTIMIZADOS ---

// Reemplazar listeners antiguos por la nueva función setZoom (definida en pages.js)
document.getElementById('zoom-in').replaceWith(document.getElementById('zoom-in').cloneNode(true));
document.getElementById('zoom-out').replaceWith(document.getElementById('zoom-out').cloneNode(true));
document.getElementById('zoom-val-input').replaceWith(document.getElementById('zoom-val-input').cloneNode(true));
document.getElementById('fit-page-btn').replaceWith(document.getElementById('fit-page-btn').cloneNode(true));

document.getElementById('zoom-in').addEventListener('click', () => {
    setZoom(scale + 0.2);
});

document.getElementById('zoom-out').addEventListener('click', () => {
    setZoom(scale - 0.2);
});

document.getElementById('zoom-val-input').addEventListener('change', (e) => {
    const val = parseInt(e.target.value);
    if (val > 0) setZoom(val / 100);
});

document.getElementById('fit-page-btn').addEventListener('click', async () => {
    if (!pdfDoc) return;
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });
    const newScale = (document.getElementById('main-view').clientWidth / viewport.width) * 0.98;
    setZoom(newScale);
});

// Zoom con Ctrl + Rueda del Ratón
window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) {
        e.preventDefault(); // Evitar zoom del navegador
        // deltaY negativo es hacia arriba (zoom in)
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        
        const mainView = document.getElementById('main-view');
        const rect = mainView.getBoundingClientRect();
        const origin = {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
        setZoom(scale + delta, origin);
    }
}, { passive: false });