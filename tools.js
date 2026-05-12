// 4. LÓGICA DE HERRAMIENTAS Y UI

// Selección de herramienta
const tools = ['cursor', 'text', 'draw', 'highlight', 'eraser'];
tools.forEach(t => {
    const btn = document.getElementById(t + '-tool');
    btn.addEventListener('click', () => {
        const wasActive = currentTool === t;
        currentTool = t;
        deselectAnnotations();
        // Actualizar UI botones
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        
        // Gestión de menús desplegables
        // 1. Ocultar otros menús
        document.querySelectorAll('.tool-dropdown').forEach(d => {
            if (d.parentElement !== btn.parentElement) d.classList.remove('show');
        });

        // 2. Toggle del menú actual si existe
        const dropdown = btn.parentElement.querySelector('.tool-dropdown');
        if (dropdown) {
            if (wasActive) dropdown.classList.toggle('show');
            else dropdown.classList.add('show');
        }
        
        // Si cambiamos a highlight, ajustar el grosor por defecto si es necesario
        if (t === 'highlight') {
            // Opcional: Sincronizar UI si se desea comportamiento específico
        }
        
        updateLayerInteractions();
    });
});

// Selección de color (Delegado para todos los paneles)
document.querySelectorAll('.color-swatch').forEach(swatch => {
    swatch.addEventListener('click', (e) => {
        currentColor = e.target.dataset.color;
        updateColorUI(currentColor);
    });
});

document.querySelectorAll('.custom-color-input').forEach(input => {
    input.addEventListener('input', (e) => {
        currentColor = e.target.value;
        updateColorUI(currentColor);
    });
});

function updateColorUI(color) {
    // Actualizar todos los swatches activos
    document.querySelectorAll('.color-swatch').forEach(s => {
        s.classList.toggle('active', s.dataset.color === color);
    });
    // Actualizar inputs de color
    document.querySelectorAll('.custom-color-input').forEach(i => i.value = color);
    
    if (selectedAnnotationElement) {
        updateAnnotationStyle('color', color);
    }
}

// Controles de Texto
document.querySelectorAll('.style-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        const style = e.currentTarget.dataset.style;
        if (style === 'bold') {
            isBold = !isBold;
            updateTextStyleButtons('bold', isBold);
            if (selectedAnnotationElement) updateAnnotationStyle('bold', isBold);
        } else if (style === 'italic') {
            isItalic = !isItalic;
            updateTextStyleButtons('italic', isItalic);
            if (selectedAnnotationElement) updateAnnotationStyle('italic', isItalic);
        }
    });
});

document.querySelectorAll('.font-size-input').forEach(input => {
    input.addEventListener('change', (e) => {
        currentFontSize = parseInt(e.target.value);
        if (selectedAnnotationElement) updateAnnotationStyle('fontSize', currentFontSize);
    });
});

function updateTextStyleButtons(style, isActive) {
    document.querySelectorAll(`.style-btn[data-style="${style}"]`).forEach(btn => {
        btn.classList.toggle('active', isActive);
    });
}

// Controles de Pincel
document.querySelectorAll('.brush-size-input').forEach(input => {
    input.addEventListener('input', (e) => {
        currentBrushSize = parseInt(e.target.value);
        // Si hay otros inputs de pincel, sincronizarlos visualmente si se desea, 
        // pero como cada herramienta tiene su rango, mejor dejarlo independiente.
    });
});

function updateLayerInteractions() {
    const drawingCanvases = mainView.querySelectorAll('.drawing-canvas');
    const textLayers = mainView.querySelectorAll('.textLayer');
    const annotationLayers = mainView.querySelectorAll('.annotation-layer');

    if (currentTool === 'draw' || currentTool === 'highlight') {
        mainView.style.cursor = 'crosshair';
        drawingCanvases.forEach(c => c.style.pointerEvents = 'auto');
        textLayers.forEach(l => l.style.pointerEvents = 'none');
        annotationLayers.forEach(l => l.classList.add('pass-through'));
    } else if (currentTool === 'text') {
        mainView.style.cursor = 'text';
        drawingCanvases.forEach(c => c.style.pointerEvents = 'none');
        textLayers.forEach(l => l.style.pointerEvents = 'auto');
        annotationLayers.forEach(l => l.classList.add('pass-through'));
    } else if (currentTool === 'eraser') {
        mainView.style.cursor = 'cell';
        drawingCanvases.forEach(c => c.style.pointerEvents = 'auto');
        // Permitir que los eventos de click lleguen a los textos
        textLayers.forEach(l => l.style.pointerEvents = 'auto'); 
        annotationLayers.forEach(l => l.classList.add('pass-through'));
    } else { // Cursor mode
        mainView.style.cursor = 'default';
        drawingCanvases.forEach(c => c.style.pointerEvents = 'none');
        textLayers.forEach(l => l.style.pointerEvents = 'auto'); // Permitir selección de texto nativo del PDF
        annotationLayers.forEach(l => l.classList.remove('pass-through'));
    }
}

// --- LÓGICA DE DIBUJO (CANVAS) ---
let isDrawing = false;
let isErasing = false;
let currentPath = [];
let activeDrawingContext = null;
let activePageNum = null;

// Nueva función para renderizar el canvas de dibujo de forma limpia
function renderCanvas(canvas, pageNum) {
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);

    const pageAnns = annotations[pageNum] || [];
    
    // 1. Dibujar las anotaciones ya guardadas
    pageAnns.forEach(ann => {
        if (ann.type === 'path') {
            drawPathOnCanvas(ann, ctx, width, height);
        }
    });

    // 2. Dibujar el trazo actual (si se está dibujando)
    if (isDrawing && pageNum === activePageNum && currentPath.length > 0) {
        const tempAnn = {
            type: 'path',
            points: currentPath,
            color: currentColor,
            width: currentBrushSize, // Usar el tamaño seleccionado en el slider de la herramienta actual
            opacity: currentTool === 'highlight' ? 0.4 : 1.0,
            isHighlight: currentTool === 'highlight'
        };
        drawPathOnCanvas(tempAnn, ctx, width, height);
    }
}

function handleContinuousErase(e) {
    const elements = document.elementsFromPoint(e.clientX, e.clientY);
    
    const textElement = elements.find(el => el.classList.contains('pdf-text-annotation'));
    if (textElement) {
        textElement.remove();
        saveAllAnnotations();
    }

    const canvas = elements.find(el => el.classList.contains('drawing-canvas'));
    if (!canvas) return;

    const pageContainer = canvas.closest('.page-container');
    const pageNumToUpdate = parseInt(pageContainer.dataset.pageNumber);
    const pageAnns = annotations[pageNumToUpdate];
    if (!pageAnns) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    let deleted = false;
    for (let i = pageAnns.length - 1; i >= 0; i--) {
        const ann = pageAnns[i];
        if (ann.type === 'path') {
            const isHit = ann.points.some(p => {
                const pX = p.x * canvas.width;
                const pY = p.y * canvas.height;
                const distance = Math.sqrt(Math.pow(pX - x, 2) + Math.pow(pY - y, 2));
                return distance < Math.max(15, ann.width / 2);
            });

            if (isHit) {
                pageAnns.splice(i, 1);
                deleted = true;
            }
        }
    }

    if (deleted) {
        renderCanvas(canvas, pageNumToUpdate);
    }
}

mainView.addEventListener('mousedown', (e) => {
    if (currentTool === 'eraser') {
        isErasing = true;
        handleContinuousErase(e); // Borrar con un solo clic también
        return;
    }

    if ((currentTool === 'draw' || currentTool === 'highlight') && e.target.classList.contains('drawing-canvas')) {
        isDrawing = true;
        const drawingCanvas = e.target;
        const pageContainer = drawingCanvas.closest('.page-container');
        activePageNum = parseInt(pageContainer.dataset.pageNumber);
        activeDrawingContext = drawingCanvas.getContext('2d');

        currentPath = [];
        const rect = drawingCanvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        currentPath.push({ x: x / drawingCanvas.width, y: y / drawingCanvas.height });
        
        renderCanvas(drawingCanvas, activePageNum);
    }
});

document.addEventListener('mousemove', (e) => {
    if (isErasing) {
        handleContinuousErase(e);
        return;
    }

    if (isDrawing && activeDrawingContext) {
        const canvas = activeDrawingContext.canvas;
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        currentPath.push({ x: x / canvas.width, y: y / canvas.height });

        renderCanvas(canvas, activePageNum);
    }

    if (dragInfo.isDown && currentTool === 'cursor') {
        if (!dragInfo.isDragging) {
            const dx = e.clientX - dragInfo.startX;
            const dy = e.clientY - dragInfo.startY;
            if (Math.sqrt(dx * dx + dy * dy) > 3) {
                dragInfo.isDragging = true;
            }
        }

        if (dragInfo.isDragging) {
            e.preventDefault();
            const textLayer = dragInfo.element.parentElement;
            const parentRect = textLayer.getBoundingClientRect();
            
            const newLeftPx = e.clientX - parentRect.left - dragInfo.offsetX;
            const newTopPx = e.clientY - parentRect.top - dragInfo.offsetY;

            dragInfo.element.style.left = (newLeftPx / parentRect.width * 100) + '%';
            dragInfo.element.style.top = (newTopPx / parentRect.height * 100) + '%';
        }
    }
});

document.addEventListener('mouseup', () => {
    if (isErasing) {
        isErasing = false;
        return;
    }

    if (isDrawing) {
        isDrawing = false;
        
        if (!annotations[activePageNum]) annotations[activePageNum] = [];
        annotations[activePageNum].push({
            type: 'path',
            points: currentPath,
            color: currentColor,
            width: currentBrushSize,
            opacity: currentTool === 'highlight' ? 0.4 : 1.0,
            isHighlight: currentTool === 'highlight'
        });
        currentPath = [];
        activeDrawingContext = null;
        activePageNum = null;
    }

    if (dragInfo.isDown) {
        if (dragInfo.isDragging) {
            saveAllAnnotations();
        } else if (currentTool === 'cursor') {
            dragInfo.element.focus();
        }
        dragInfo = { isDown: false, isDragging: false, element: null, startX: 0, startY: 0 };
    }
});

function drawPathOnCanvas(ann, drawingCtx, width, height) {
    if (!ann.points || ann.points.length === 0) return;

    drawingCtx.beginPath();
    drawingCtx.moveTo(ann.points[0].x * width, ann.points[0].y * height);

    // Para dibujar un punto si solo hay una coordenada
    if (ann.points.length === 1) {
        drawingCtx.lineTo((ann.points[0].x * width) + 0.1, (ann.points[0].y * height) + 0.1);
    } else {
        for (let i = 1; i < ann.points.length; i++) {
            drawingCtx.lineTo(ann.points[i].x * width, ann.points[i].y * height);
        }
    }

    drawingCtx.strokeStyle = ann.color;
    drawingCtx.lineWidth = ann.width;
    drawingCtx.lineCap = 'round';
    drawingCtx.lineJoin = 'round';
    drawingCtx.globalAlpha = ann.opacity;
    drawingCtx.globalCompositeOperation = ann.isHighlight ? 'multiply' : 'source-over';
    drawingCtx.stroke();
    drawingCtx.globalAlpha = 1.0;
    drawingCtx.globalCompositeOperation = 'source-over';
}

// --- LÓGICA DE TEXTO Y GESTIÓN DE ANOTACIONES ---
mainView.addEventListener('click', (e) => {
    // Crear texto
    if (currentTool === 'text' && e.target.classList.contains('textLayer')) {
        const textLayer = e.target;
        const rect = textLayer.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / rect.width;
        const relY = (e.clientY - rect.top) / rect.height;
        createTextBox(relX, relY, "", { color: currentColor, fontSize: currentFontSize, bold: isBold, italic: isItalic }, textLayer);
    } else if (e.target.closest('.page-container') && !e.target.closest('.pdf-text-annotation')) {
        deselectAnnotations();
    }
});


function createTextBox(relX, relY, text, styles, textLayer, rotation = 0) {
    const div = document.createElement('div');
    div.contentEditable = false;
    div.className = 'pdf-text-annotation';
    div.style.left = (relX * 100) + '%';
    div.style.top = (relY * 100) + '%';
    
    div.dataset.color = styles.color;
    div.dataset.fontSize = styles.fontSize;
    div.dataset.bold = String(styles.bold);
    div.dataset.italic = String(styles.italic);

    div.style.color = div.dataset.color;
    div.style.fontSize = (parseInt(styles.fontSize) * scale) + 'px';
    div.style.fontWeight = styles.bold ? 'bold' : 'normal';
    div.style.fontStyle = styles.italic ? 'italic' : 'normal';
    div.innerText = text;

    if (styles.width) {
        div.style.width = (styles.width * 100) + '%';
    }
    
    // Aplica la rotación al texto para que coincida con la de la página
    div.style.transform = `translate(0, -50%) rotate(${rotation}deg)`;

    div.addEventListener('mousedown', handleAnnotationMouseDown);
    
    // Doble clic para editar texto
    div.addEventListener('dblclick', () => {
        div.contentEditable = true;
        div.focus();
    });

    // Al perder foco, dejar de editar para permitir arrastre limpio
    div.addEventListener('blur', () => {
        div.contentEditable = false;
        saveAllAnnotations();
    });

    textLayer.appendChild(div);
    if (text === "") {
        selectAnnotation(div); // Seleccionar inmediatamente para protegerlo del borrado
        // Usar setTimeout para asegurar que el elemento está en el DOM y renderizado antes de enfocar
        setTimeout(() => {
            div.contentEditable = true;
            div.focus();
        }, 0);
    }
}

function handleAnnotationMouseDown(e) {
    const element = e.currentTarget;
    
    // Si ya estamos editando (tiene foco y cursor), no interferir para permitir mover el cursor de texto
    if (element.isContentEditable) return;

    selectAnnotation(element);

    // Permitir mover con herramienta Cursor o Texto
    if (currentTool === 'cursor' || currentTool === 'text') {
        e.preventDefault();
        const elementRect = element.getBoundingClientRect();
        dragInfo = { 
            isDown: true, 
            isDragging: false, 
            element: element, 
            startX: e.clientX, 
            startY: e.clientY,
            offsetX: e.clientX - elementRect.left,
            offsetY: e.clientY - elementRect.top
        };
    }
}

function selectAnnotation(element) {
    if (selectedAnnotationElement) {
        selectedAnnotationElement.classList.remove('selected');
    }
    selectedAnnotationElement = element;
    selectedAnnotationElement.classList.add('selected');

    currentColor = element.dataset.color;
    currentFontSize = parseInt(element.dataset.fontSize);
    isBold = element.dataset.bold === 'true';
    isItalic = element.dataset.italic === 'true';

    updateColorUI(currentColor);
    document.querySelectorAll('.font-size-input').forEach(i => i.value = currentFontSize);
    updateTextStyleButtons('bold', isBold);
    updateTextStyleButtons('italic', isItalic);
}

function deselectAnnotations() {
    if (selectedAnnotationElement) {
        // Si es una caja de texto vacía, eliminarla al deseleccionar (cuando el usuario termina con ella)
        if (selectedAnnotationElement.classList.contains('pdf-text-annotation') && 
            selectedAnnotationElement.innerText.trim() === "") {
            selectedAnnotationElement.remove();
        }

        selectedAnnotationElement.classList.remove('selected');
        selectedAnnotationElement = null;
    }
}

function updateAnnotationStyle(property, value) {
    if (!selectedAnnotationElement) return;
    const element = selectedAnnotationElement;
    element.dataset[property] = value;

    if (property === 'color') element.style.color = value;
    if (property === 'fontSize') element.style.fontSize = (value * scale) + 'px';
    if (property === 'bold') element.style.fontWeight = value ? 'bold' : 'normal';
    if (property === 'italic') element.style.fontStyle = value ? 'italic' : 'normal';
    
    saveAllAnnotations();
}

function saveAllAnnotations() {
    if (!pdfDoc) return;

    // 1. Obtener un conjunto de números de página para todas las páginas actualmente renderizadas en el DOM.
    const renderedPageNumbers = new Set();
    mainView.querySelectorAll('.page-container[data-rendered="true"]').forEach(pc => {
        renderedPageNumbers.add(pc.dataset.pageNumber);
    });

    // 2. Para cada página renderizada, limpiar sus anotaciones de texto antiguas del objeto `annotations`.
    // Esto es crucial porque deja intactas las anotaciones de las páginas no renderizadas, evitando la pérdida de datos.
    for (const pNum of renderedPageNumbers) {
        if (annotations[pNum]) {
            annotations[pNum] = annotations[pNum].filter(a => a.type === 'path');
        }
    }

    // 3. Recorrer todos los cuadros de texto del DOM (que pertenecen a páginas renderizadas).
    const boxes = mainView.querySelectorAll('.pdf-text-annotation');
    boxes.forEach(box => {
        if (box.innerText.trim() === "") {
            // Solo borrar si NO es el elemento seleccionado actualmente
            if (box !== selectedAnnotationElement) {
                box.remove(); 
            }
            return;
        }

        const pageContainer = box.closest('.page-container');
        if (!pageContainer) return;
        const pageNumForAnn = parseInt(pageContainer.dataset.pageNumber);
        
        const left = parseFloat(box.style.left) / 100;
        const top = parseFloat(box.style.top) / 100;

        let relWidth = undefined;
        if (box.style.width) {
            if (box.style.width.endsWith('%')) {
                relWidth = parseFloat(box.style.width) / 100;
            } else {
                const parentWidth = box.parentElement.offsetWidth;
                relWidth = parseFloat(box.style.width) / parentWidth;
            }
        }
        
        const textAnn = { 
            type: 'text', 
            text: box.innerText, 
            relX: left, 
            relY: top, 
            styles: { 
                color: box.dataset.color, 
                fontSize: parseInt(box.dataset.fontSize), 
                bold: box.dataset.bold === 'true', 
                italic: box.dataset.italic === 'true',
                width: relWidth
            } 
        };

        // 4. Añadir el estado actual del cuadro de texto de nuevo al objeto `annotations`.
        if (!annotations[pageNumForAnn]) {
            annotations[pageNumForAnn] = [];
        }
        annotations[pageNumForAnn].push(textAnn);
    });
}