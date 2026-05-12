let pageObservers = [];
let zoomDebounce = null;
let renderedScale = 1.2; // Mantiene el registro de la escala real renderizada en el canvas

async function setupPages() {
    if (!pdfDoc) return;

    // Actualizamos la escala renderizada a la actual
    renderedScale = scale;

    // NO limpiamos mainView.innerHTML para evitar pantallazo blanco.
    // Sincronizamos los contenedores existentes.

    pageObservers.forEach(obs => obs.disconnect());
    pageObservers = [];

    // Observer para renderizar/des-renderizar páginas cuando entran/salen del viewport
    const pageRenderObserver = new IntersectionObserver(handlePageRender, { root: mainView.parentElement, rootMargin: '1000px' });
    // Observer para actualizar el número de página actual
    const currentPageObserver = new IntersectionObserver(handleCurrentPageUpdate, { root: mainView.parentElement, threshold: 0.4 });
    pageObservers.push(pageRenderObserver, currentPageObserver);

    for (let i = 1; i <= pdfDoc.numPages; i++) {
        const page = await pdfDoc.getPage(i);
        const rotation = pageRotations[i] || 0;
        const viewport = page.getViewport({ scale, rotation });

        let pageContainer = document.getElementById(`page-container-${i}`);

        if (!pageContainer) {
            pageContainer = document.createElement('div');
            pageContainer.id = `page-container-${i}`;
            pageContainer.className = 'page-container';
            pageContainer.dataset.pageNumber = i;
            mainView.appendChild(pageContainer);
        }
        // Actualizamos dimensiones físicas del contenedor
        pageContainer.style.width = `${viewport.width}px`;
        pageContainer.style.height = `${viewport.height}px`;

        // TRUCO LOD: Si ya tiene contenido (canvas antiguo), lo estiramos para que ocupe 
        // todo el nuevo tamaño del contenedor hasta que se renderice el nuevo.
        // Esto evita espacios en blanco o saltos visuales.
        if (pageContainer.children.length > 0) {
            Array.from(pageContainer.children).forEach(child => {
                child.style.width = '100%';
                child.style.height = '100%';
                child.style.transform = 'none'; // Quitamos transformaciones previas del zoom rápido
            });
            // Marcamos como "no renderizado" para que el observer dispare el renderizado de alta calidad
            delete pageContainer.dataset.rendered;
        } pageRenderObserver.observe(pageContainer);
        currentPageObserver.observe(pageContainer);
    }
}

const handlePageRender = (entries, observer) => {
    entries.forEach(entry => {
        const pageContainer = entry.target;
        if (entry.isIntersecting) {
            // Renderizamos si no está renderizado
            if (!pageContainer.dataset.rendered) {
                const pageNumToRender = parseInt(pageContainer.dataset.pageNumber);
                renderPage(pageNumToRender, pageContainer, 1.0); // Calidad estándar (1.0)
            }
        } else {
            // Des-renderizar para ahorrar memoria
            if (pageContainer.dataset.rendered) {
                pageContainer.innerHTML = '';
                delete pageContainer.dataset.rendered;
            }
        }
    });
};

const handleCurrentPageUpdate = (entries, observer) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            const pageNumToShow = entry.target.dataset.pageNumber;
            pageNum = parseInt(pageNumToShow); // Guardar la página más visible globalmente
            document.getElementById('page-num').value = pageNum;
        }
    });
};

async function renderPage(num, pageContainer, qualityMultiplier = 1.0) {
    // Si ya estamos renderizando esta página, evitamos duplicar
    if (pageContainer.dataset.rendering === 'true') {
        return;
    }
    pageContainer.dataset.rendering = 'true';
    const page = await pdfDoc.getPage(num);
    const rotation = pageRotations[num] || 0;

    // Usamos devicePixelRatio para evitar borrosidad en pantallas HD/Retina
    // Multiplicamos por qualityMultiplier (2.0 para idle high-res)
    const outputScale = (window.devicePixelRatio || 1) * qualityMultiplier;

    // Viewport para el renderizado interno (alta resolución)
    const viewport = page.getViewport({ scale: scale * outputScale, rotation });

    // Viewport para dimensiones CSS (tamaño en pantalla)
    const cssViewport = page.getViewport({ scale: scale, rotation });


    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-canvas';
    const drawingCanvas = document.createElement('canvas');
    drawingCanvas.className = 'drawing-canvas';
    const textLayer = document.createElement('div');
    textLayer.className = 'textLayer';
    const annotationLayer = document.createElement('div');
    annotationLayer.className = 'annotation-layer';

    // Dimensiones internas (alta resolución)
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    drawingCanvas.width = Math.floor(viewport.width);
    drawingCanvas.height = Math.floor(viewport.height);

    // Dimensiones CSS (tamaño visual)
    // Usamos 100% para que se ajuste al contenedor, que ya tiene el tamaño correcto
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    drawingCanvas.style.width = '100%';
    drawingCanvas.style.height = '100%';
    textLayer.style.width = '100%';
    textLayer.style.height = '100%';
    annotationLayer.style.width = '100%';
    annotationLayer.style.height = '100%';

    // Renderizado en segundo plano (no lo añadimos al DOM todavía)
    const renderContext = {
        canvasContext: canvas.getContext('2d'),
        viewport: viewport
    };

    try {
        const renderTask = page.render(renderContext);
        const textContent = await page.getTextContent();

        // Esperar a que el canvas se renderice
        await renderTask.promise;

        // Renderizar dibujos
        if (annotations[num]) {
            const drawingCtx = drawingCanvas.getContext('2d');
            annotations[num].forEach(ann => {
                if (ann.type === 'text') {
                    // Para texto, necesitamos ajustar la escala si es high-res
                    // createTextBox usa % relativo, así que funciona bien con width: 100%
                    createTextBox(ann.relX, ann.relY, ann.text, ann.styles, textLayer, rotation);
                } else if (ann.type === 'path') {
                    drawPathOnCanvas(ann, drawingCtx, drawingCanvas.width, drawingCanvas.height);
                }
            });
        }

        // Renderizar enlaces
        const annotationsData = await page.getAnnotations();
        annotationsData.forEach(ann => {
            if (ann.subtype === 'Link' && ann.url) {
                const [x1, y1, x2, y2] = cssViewport.convertToViewportRectangle(ann.rect);
                const x = Math.min(x1, x2);
                const y = Math.min(y1, y2);
                const width = Math.abs(x1 - x2);
                const height = Math.abs(y1 - y2);

                const a = document.createElement('a');
                a.href = ann.url;
                a.target = '_blank';
                a.style.left = `${x}px`;
                a.style.top = `${y}px`;
                a.style.width = `${width}px`;
                a.style.height = `${height}px`;

                annotationLayer.appendChild(a);
            }
        });
        // --- SWAP OPTIMIZADO ---
        // Esperamos 200ms para asegurar suavidad y evitar parpadeos
        setTimeout(() => {
            // Limpiamos el contenedor (quitamos la versión borrosa/antigua)
            pageContainer.innerHTML = '';
            // Añadimos la nueva versión nítida
            pageContainer.append(canvas, annotationLayer, drawingCanvas, textLayer);

            // Renderizar la capa de texto para permitir la selección
            pdfjsLib.renderTextLayer({
                textContent: textContent,
                container: textLayer,
                viewport: cssViewport,
                textDivs: []
            });

            pageContainer.dataset.rendered = 'true';
            delete pageContainer.dataset.rendering;

            updateLayerInteractions();
            document.getElementById('zoom-val-input').value = Math.round(scale * 100);
        }, 200); // Retardo de 0.2s solicitado

    } catch (e) {
        console.error("Error rendering page " + num, e);
        delete pageContainer.dataset.rendering;
    }
}

// 3. CONTROLES DE NAVEGACIÓN Y ZOOM
document.getElementById('prev-page').addEventListener('click', () => {
    if (!pdfDoc || pageNum <= 1) return;
    const targetNum = pageNum - 1;
    document.getElementById(`page-container-${targetNum}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

document.getElementById('next-page').addEventListener('click', () => {
    if (!pdfDoc || pageNum >= pdfDoc.numPages) return;
    const targetNum = pageNum + 1;
    document.getElementById(`page-container-${targetNum}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

document.getElementById('page-num').addEventListener('change', (e) => {
    if (!pdfDoc) return;
    let num = parseInt(e.target.value);
    if (num >= 1 && num <= pdfDoc.numPages) {
        document.getElementById(`page-container-${num}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
});

// --- LÓGICA DE ZOOM OPTIMIZADO (LOD) ---

/**
 * Aplica un zoom visual inmediato (CSS) y programa un renderizado de alta calidad.
 * @param {number} newScale - La nueva escala deseada.
 */
async function setZoom(newScale) {
    // Límites de zoom
    if (newScale > 5) newScale = 5;
    if (newScale < 0.25) newScale = 0.25;

    saveAllAnnotations();
    scale = newScale;

    // Actualizar input de valor
    document.getElementById('zoom-val-input').value = Math.round(scale * 100);

    // 1. ZOOM VISUAL INSTANTÁNEO (CSS Transform)
    // Calculamos la relación entre lo que queremos ver y lo que está pintado actualmente
    const visualRatio = scale / renderedScale;

    const containers = document.querySelectorAll('.page-container');
    containers.forEach(container => {
        // Obtenemos el viewport base de la página (sin rotación compleja para simplificar width/height)
        // Nota: Usamos el tamaño actual y lo escalamos proporcionalmente
        const currentWidth = parseFloat(container.style.width);
        const currentHeight = parseFloat(container.style.height);

        // Ajustamos el contenedor físico para que el scroll y layout se actualicen
        // Como renderedScale es la base, el nuevo tamaño es (tamaño base * visualRatio)
        // Pero es más fácil: si sabemos el tamaño original, calculamos. 
        // Truco: Multiplicamos el tamaño actual por el ratio relativo al cambio anterior? 
        // Mejor: Recalculamos basado en el viewport original si fuera posible, pero aquí haremos un ajuste visual:

        // Aplicamos transformación a los hijos (Canvas, Capas)
        // El contenedor crece físicamente, el contenido se estira visualmente
        const children = container.children;
        for (let child of children) {
            child.style.transform = `scale(${visualRatio})`;
            // Aseguramos que el ancho/alto del contenedor coincida con el contenido escalado
        }

        // Para que el layout fluya, necesitamos actualizar el width/height del container
        // El container tiene el tamaño del renderedScale. Lo multiplicamos por el ratio.
        // Sin embargo, setupPages lo recalculará exacto después.
        // Para el efecto visual inmediato, podemos dejar el container como está y usar transform en el container?
        // No, eso rompe el scroll.
        // Estrategia: Cambiar width/height del container y scale() del contenido.

        // Recuperamos el tamaño base (renderizado) dividiendo por la escala anterior (aprox)
        // O simplemente esperamos al debounce si el salto es pequeño.
        // Para hacerlo bien tipo Edge:

        // Opción B: CSS Zoom en todo el mainView (más rápido pero menos preciso con scrollbars nativos)
        // Opción A (Implementada): Transform en hijos.

        // Ajuste simple: Solo transformamos visualmente hasta que el debounce termine.
        // El usuario verá el pixelado (LOD) brevemente.
        for (let child of children) {
            child.style.transform = `scale(${visualRatio})`;
        }

        // Ajustamos dimensiones del contenedor para que el scroll responda
        // Necesitamos saber el tamaño original de la página. 
        // Como no lo tenemos fácil sin consultar pdfDoc, usamos una aproximación basada en el cambio relativo.
        // O simplemente dejamos que setupPages arregle el layout y solo escalamos visualmente el contenido "in-place"
        // lo cual puede causar solapamiento, así que ajustamos márgenes o dimensiones.

        // Solución robusta:
        // El width actual corresponde a renderedScale.
        // Nuevo width = width * visualRatio.
        container.style.width = `${parseFloat(container.dataset.originalWidth || container.style.width) * visualRatio}px`;
        container.style.height = `${parseFloat(container.dataset.originalHeight || container.style.height) * visualRatio}px`;

        // Guardamos width original en dataset si no existe para referencia
        if (!container.dataset.originalWidth) {
            // Esto es un hack temporal, lo ideal es setupPages. 
            // Si cambiamos el style.width, perdemos la referencia del renderedScale anterior.
            // Así que mejor NO tocar el style.width hasta el setupPages, 
            // PERO entonces el scroll no cambia.

            // Vamos a confiar en el debounce rápido.
        }
    });

    // Actualizar CSS variables o estilos globales si fuera necesario

    // 2. DEBOUNCE RE-RENDER (Alta Calidad)
    if (zoomDebounce) clearTimeout(zoomDebounce);

    zoomDebounce = setTimeout(async () => {
        const currentPageBeforeZoom = pageNum;

        // Aquí ocurre la magia: Se destruye el DOM pixelado y se crea el nítido
        await setupPages();

        // Restaurar posición de scroll
        document.getElementById(`page-container-${currentPageBeforeZoom}`)?.scrollIntoView({ behavior: 'auto', block: 'start' });
    }, 200); // 200ms de espera tras dejar de hacer zoom
}

// Modificar setupPages para guardar dimensiones base para el truco de CSS
const originalSetupPages = setupPages;
setupPages = async function () {
    if (!pdfDoc) return;
    // NO limpiamos mainView.innerHTML para evitar pantallazo blanco.
    // Sincronizamos los contenedores existentes.
    pageObservers.forEach(obs => obs.disconnect());
    pageObservers = [];

    const pageRenderObserver = new IntersectionObserver(handlePageRender, { root: mainView.parentElement, rootMargin: '1000px' });
    const currentPageObserver = new IntersectionObserver(handleCurrentPageUpdate, { root: mainView.parentElement, threshold: 0.4 });
    pageObservers.push(pageRenderObserver, currentPageObserver);

    renderedScale = scale; // Sincronizar escala renderizada

    for (let i = 1; i <= pdfDoc.numPages; i++) {
        const page = await pdfDoc.getPage(i);
        const rotation = pageRotations[i] || 0;
        const viewport = page.getViewport({ scale, rotation });

        let pageContainer = document.getElementById(`page-container-${i}`);
        if (!pageContainer) {
            pageContainer = document.createElement('div');
            pageContainer.id = `page-container-${i}`;
            pageContainer.className = 'page-container';
            pageContainer.dataset.pageNumber = i;
            mainView.appendChild(pageContainer);
        }
        
        pageContainer.style.width = `${viewport.width}px`;
        pageContainer.style.height = `${viewport.height}px`;

        // Guardamos dimensiones base para cálculos de zoom rápido si fuera necesario
        pageContainer.dataset.baseWidth = viewport.width;
        pageContainer.dataset.baseHeight = viewport.height;

        // TRUCO LOD: Si ya tiene contenido (canvas antiguo), lo estiramos
        if (pageContainer.children.length > 0) {
            Array.from(pageContainer.children).forEach(child => {
                child.style.width = '100%';
                child.style.height = '100%';
                child.style.transform = 'none'; 
            });
            delete pageContainer.dataset.rendered;
            delete pageContainer.dataset.quality;
        }

        pageRenderObserver.observe(pageContainer);
        currentPageObserver.observe(pageContainer);
    }
};

// Sobrescribir la función setZoom para usar la lógica de CSS Transform en los contenedores existentes
async function setZoom(newScale, origin = null) {
    if (newScale > 5) newScale = 5;
    if (newScale < 0.25) newScale = 0.25;

    const oldScale = scale;
    scale = newScale;
    document.getElementById('zoom-val-input').value = Math.round(scale * 100);

    const mainView = document.getElementById('main-view');

    // 1. CALCULAR POSICIÓN DE SCROLL
    // Si tenemos origen (mouse), usamos ese. Si no, el centro del visor.
    const clientCenterX = origin ? origin.x : mainView.clientWidth / 2;
    const clientCenterY = origin ? origin.y : mainView.clientHeight / 2;

    // Punto en el contenido (coordenadas absolutas de scroll)
    const contentX = mainView.scrollLeft + clientCenterX;
    const contentY = mainView.scrollTop + clientCenterY;

    // Ratio de zoom
    const zoomRatio = scale / oldScale;

    // Nuevo punto en el contenido
    const newContentX = contentX * zoomRatio;
    const newContentY = contentY * zoomRatio;

    const visualRatio = scale / renderedScale;

    // Aplicar transformación visual inmediata
    const containers = document.querySelectorAll('.page-container');
    containers.forEach(container => {
        // Si el contenedor ya fue renderizado (tiene canvas)
        if (container.children.length > 0) {
            // Aplicar transform a los hijos
            Array.from(container.children).forEach(child => {
                child.style.transform = `scale(${visualRatio})`;
                child.style.transformOrigin = '0 0'; // Asegurar origen correcto
            });

            // Usamos dataset.baseWidth que guardamos en setupPages
            if (container.dataset.baseWidth) {
                container.style.width = `${parseFloat(container.dataset.baseWidth) * visualRatio}px`;
                container.style.height = `${parseFloat(container.dataset.baseHeight) * visualRatio}px`;
            }
        }
    });

    // 3. APLICAR NUEVO SCROLL
    mainView.scrollLeft = newContentX - clientCenterX;
    mainView.scrollTop = newContentY - clientCenterY;

    // 2. DEBOUNCE
    if (zoomDebounce) clearTimeout(zoomDebounce);
    zoomDebounce = setTimeout(async () => {
        // Guardar posición exacta antes de re-renderizar
        const scrollLeft = mainView.scrollLeft;
        const scrollTop = mainView.scrollTop;
        
        await setupPages(); 
        
        // Restaurar posición exacta
        mainView.scrollLeft = scrollLeft;
        mainView.scrollTop = scrollTop;
    }, 150);
}

document.getElementById('rotate-page-btn').addEventListener('click', async () => {
    if (!pdfDoc) return;

    const pageToRotate = pageNum;

    // Calcular nueva rotación (0, 90, 180, 270)
    const currentRotation = pageRotations[pageToRotate] || 0;
    pageRotations[pageToRotate] = (currentRotation + 90) % 360;

    saveAllAnnotations();
    await setupPages();

    // Volver a la página que se giró
    document.getElementById(`page-container-${pageToRotate}`)?.scrollIntoView({ behavior: 'auto', block: 'center' });
});