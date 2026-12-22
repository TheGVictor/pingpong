import {
  escapeHtml,
  formatAddedTimestamp,
  getFirstName,
  renderAvatar,
} from '../format.js';
import { createModalHost, setFormLoading } from './modalHost.js';

const CROP_VIEW_SIZE = 260;
const EXPORT_SIZE = 220;
const MAX_SOURCE_SIDE = 1200;

function loadImageElement(source) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let objectUrl = '';

    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);

      const longest = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
      if (longest > MAX_SOURCE_SIDE) {
        const ratio = MAX_SOURCE_SIDE / longest;
        const offscreen = document.createElement('canvas');
        offscreen.width = Math.round((img.naturalWidth || img.width) * ratio);
        offscreen.height = Math.round((img.naturalHeight || img.height) * ratio);
        const ctx = offscreen.getContext('2d');
        ctx.drawImage(img, 0, 0, offscreen.width, offscreen.height);
        resolve(offscreen);
        return;
      }

      resolve(img);
    };

    img.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(
        new Error(
          typeof source === 'string'
            ? 'Não foi possível carregar esta foto para recorte. Escolha uma imagem do aparelho.'
            : 'Formato de imagem não suportado.',
        ),
      );
    };

    if (typeof File !== 'undefined' && source instanceof File) {
      if (!source.type.startsWith('image/')) {
        reject(new Error('Selecione um arquivo de imagem válido.'));
        return;
      }
      objectUrl = URL.createObjectURL(source);
      img.src = objectUrl;
    } else if (typeof source === 'string' && source.trim()) {
      img.src = source.trim();
    } else {
      reject(new Error('Imagem inválida.'));
    }
  });
}

function getSourceDimensions(sourceEl, rotationDeg) {
  const rawW = sourceEl.naturalWidth || sourceEl.width || 1;
  const rawH = sourceEl.naturalHeight || sourceEl.height || 1;
  const quarter = ((rotationDeg % 360) + 360) % 360;
  return quarter === 90 || quarter === 270
    ? { width: rawH, height: rawW, rawWidth: rawW, rawHeight: rawH }
    : { width: rawW, height: rawH, rawWidth: rawW, rawHeight: rawH };
}

/**
 * Interactive circular avatar cropper with drag, zoom slider, pinch-to-zoom, and 90deg rotate.
 */
export async function openPhotoCropModal({ modalRoot, source, onConfirm, onToast }) {
  let imageEl;
  try {
    imageEl = await loadImageElement(source);
  } catch (error) {
    onToast?.(error.message, true);
    return;
  }

  let rotation = 0;
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;

  const getBaseCoverScale = () => {
    const dims = getSourceDimensions(imageEl, rotation);
    return Math.max(CROP_VIEW_SIZE / dims.width, CROP_VIEW_SIZE / dims.height);
  };

  const clampOffsets = () => {
    const dims = getSourceDimensions(imageEl, rotation);
    const scale = getBaseCoverScale() * zoom;
    const halfDrawW = (dims.width * scale) / 2;
    const halfDrawH = (dims.height * scale) / 2;
    const halfView = CROP_VIEW_SIZE / 2;
    const maxX = Math.max(0, halfDrawW - halfView);
    const maxY = Math.max(0, halfDrawH - halfView);

    offsetX = Math.max(-maxX, Math.min(maxX, offsetX));
    offsetY = Math.max(-maxY, Math.min(maxY, offsetY));
  };

  const { close } = createModalHost(
    modalRoot,
    'Ajustar e Redimensionar Foto',
    `
      <div class="cropper-stage-wrap">
        <canvas
          id="avatar-crop-canvas"
          class="cropper-canvas"
          width="${CROP_VIEW_SIZE}"
          height="${CROP_VIEW_SIZE}"
          aria-label="Área de recorte da foto"
        ></canvas>
        <div class="cropper-help">Arraste para posicionar • use o zoom abaixo ou pinça</div>
      </div>

      <div class="cropper-controls">
        <button type="button" id="crop-zoom-out-btn" class="cropper-step-btn" aria-label="Diminuir zoom">−</button>
        <input
          type="range"
          id="crop-zoom-range"
          class="cropper-slider"
          min="1"
          max="3.5"
          step="0.02"
          value="1"
          aria-label="Zoom da foto"
        />
        <button type="button" id="crop-zoom-in-btn" class="cropper-step-btn" aria-label="Aumentar zoom">+</button>
        <button type="button" id="crop-rotate-btn" class="btn btn-sm btn-secondary" title="Girar 90°">↺ Girar</button>
      </div>

      <div class="modal-actions">
        <button type="button" id="crop-cancel-btn" class="btn btn-secondary">Cancelar</button>
        <button type="button" id="crop-save-btn" class="btn btn-primary">Usar Foto</button>
      </div>
    `,
  );

  const canvas = modalRoot.querySelector('#avatar-crop-canvas');
  const zoomRange = modalRoot.querySelector('#crop-zoom-range');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = CROP_VIEW_SIZE * dpr;
  canvas.height = CROP_VIEW_SIZE * dpr;
  canvas.style.width = `${CROP_VIEW_SIZE}px`;
  canvas.style.height = `${CROP_VIEW_SIZE}px`;

  const renderImageToCanvas = (ctx, targetSize, withOverlayMask) => {
    const scaleFactor = targetSize / CROP_VIEW_SIZE;
    const baseScale = getBaseCoverScale() * zoom * scaleFactor;
    const dims = getSourceDimensions(imageEl, rotation);

    ctx.clearRect(0, 0, targetSize, targetSize);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, targetSize, targetSize);

    ctx.save();
    ctx.translate(
      targetSize / 2 + offsetX * scaleFactor,
      targetSize / 2 + offsetY * scaleFactor,
    );
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(baseScale, baseScale);
    ctx.drawImage(imageEl, -dims.rawWidth / 2, -dims.rawHeight / 2);
    ctx.restore();

    if (withOverlayMask) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, targetSize, targetSize);
      ctx.arc(targetSize / 2, targetSize / 2, targetSize * 0.48, 0, Math.PI * 2, true);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
      ctx.fill('evenodd');

      ctx.beginPath();
      ctx.arc(targetSize / 2, targetSize / 2, targetSize * 0.48, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  };

  const drawPreview = () => {
    clampOffsets();
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderImageToCanvas(ctx, CROP_VIEW_SIZE, true);
    ctx.restore();
    zoomRange.value = zoom.toFixed(2);
  };

  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let pinchDistStart = null;
  let pinchZoomStart = 1;

  canvas.addEventListener('pointerdown', (e) => {
    if (pinchDistStart !== null) return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!dragging || pinchDistStart !== null) return;
    offsetX += e.clientX - lastX;
    offsetY += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    drawPreview();
  });

  const stopDrag = () => {
    dragging = false;
  };
  canvas.addEventListener('pointerup', stopDrag);
  canvas.addEventListener('pointercancel', stopDrag);

  canvas.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 2) {
        dragging = false;
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchDistStart = Math.hypot(dx, dy);
        pinchZoomStart = zoom;
      }
    },
    { passive: true },
  );

  canvas.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length === 2 && pinchDistStart) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const nextDist = Math.hypot(dx, dy);
        zoom = Math.max(1, Math.min(3.5, pinchZoomStart * (nextDist / pinchDistStart)));
        drawPreview();
      }
    },
    { passive: false },
  );

  canvas.addEventListener(
    'touchend',
    (e) => {
      if (e.touches.length < 2) {
        pinchDistStart = null;
      }
    },
    { passive: true },
  );

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      zoom = Math.max(1, Math.min(3.5, zoom + delta));
      drawPreview();
    },
    { passive: false },
  );

  zoomRange.addEventListener('input', () => {
    zoom = Number(zoomRange.value) || 1;
    drawPreview();
  });

  modalRoot.querySelector('#crop-zoom-out-btn').addEventListener('click', () => {
    zoom = Math.max(1, Number((zoom - 0.2).toFixed(2)));
    drawPreview();
  });
  modalRoot.querySelector('#crop-zoom-in-btn').addEventListener('click', () => {
    zoom = Math.min(3.5, Number((zoom + 0.2).toFixed(2)));
    drawPreview();
  });
  modalRoot.querySelector('#crop-rotate-btn').addEventListener('click', () => {
    rotation = (rotation + 90) % 360;
    offsetX = 0;
    offsetY = 0;
    drawPreview();
  });

  modalRoot.querySelector('#crop-cancel-btn').addEventListener('click', close);

  const saveBtn = modalRoot.querySelector('#crop-save-btn');
  saveBtn.addEventListener('click', async () => {
    if (saveBtn.disabled) return;
    setFormLoading(modalRoot, true, { button: saveBtn, loadingText: 'Salvando…' });
    try {
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = EXPORT_SIZE;
      exportCanvas.height = EXPORT_SIZE;
      const exportCtx = exportCanvas.getContext('2d');
      renderImageToCanvas(exportCtx, EXPORT_SIZE, false);

      let dataUrl = exportCanvas.toDataURL('image/jpeg', 0.78);
      if (dataUrl.length > 95000) {
        dataUrl = exportCanvas.toDataURL('image/jpeg', 0.62);
      }

      await onConfirm?.(dataUrl);
      close();
    } catch {
      onToast?.(
        'Não foi possível exportar o recorte dessa URL externa. Escolha uma foto do aparelho.',
        true,
      );
      setFormLoading(modalRoot, false, { button: saveBtn });
    }
  });

  drawPreview();
}

/**
 * Lightbox modal expanding a player's profile photo with 1-tap edit, crop/resize, and remove actions.
 */
export function openPhotoViewerModal({
  modalRoot,
  player,
  subtitle = '',
  initialIndex = 0,
  readOnly = false,
  onSavePhoto,
  onDeletePhoto,
  onOpenHistory,
  onToast,
}) {
  if (!player) return;

  let currentPlayer = player;

  const buildEntries = (pl) => {
    const hist = Array.isArray(pl.photoHistory) ? [...pl.photoHistory] : [];
    if (pl.photoUrl && !hist.some((h) => h.photoUrl === pl.photoUrl)) {
      hist.unshift({
        id: `legacy_${pl.id}`,
        photoUrl: pl.photoUrl,
        addedByName: '',
        createdAt: '',
      });
    }
    if (pl.photoUrl) {
      const curIdx = hist.findIndex((h) => h.photoUrl === pl.photoUrl);
      if (curIdx > 0) {
        const [cur] = hist.splice(curIdx, 1);
        hist.unshift(cur);
      }
    }
    return hist;
  };

  let entries = buildEntries(currentPlayer);
  let activeIdx =
    entries.length > 0 ? Math.max(0, Math.min(entries.length - 1, Number(initialIndex) || 0)) : 0;

  const renderContent = () => {
    const entry = entries[activeIdx] || null;
    const hasPhoto = Boolean(entry?.photoUrl);
    const total = entries.length;
    const isCurrentActive = Boolean(entry && entry.photoUrl === currentPlayer.photoUrl);

    let attributionLine = '';
    if (entry) {
      const by = entry.addedByName ? getFirstName(entry.addedByName) : '';
      const when = entry.createdAt ? formatAddedTimestamp(entry.createdAt) : '';
      if (by && when) {
        attributionLine = `📷 Trocada por ${by}, ${when}`;
      } else if (by) {
        attributionLine = `📷 Trocada por ${by}`;
      } else if (when) {
        attributionLine = `📷 Enviada ${when}`;
      } else {
        attributionLine = isCurrentActive ? '📷 Foto atual do perfil' : '📷 Foto anterior';
      }
    }

    return `
      <div class="photo-viewer-stage">
        <div class="photo-viewer-carousel">
          ${
            total > 1
              ? `<button type="button" id="viewer-prev-btn" class="photo-nav-btn" aria-label="Foto anterior" title="Foto anterior">‹</button>`
              : ''
          }
          ${
            hasPhoto
              ? `<img src="${escapeHtml(entry.photoUrl)}" alt="Foto de ${escapeHtml(currentPlayer.name)}" class="photo-viewer-img" />`
              : `<div class="photo-viewer-empty">
                   ${renderAvatar(currentPlayer, 'avatar-jumbo')}
                   <span class="photo-viewer-empty-text">Sem foto cadastrada ainda</span>
                 </div>`
          }
          ${
            total > 1
              ? `<button type="button" id="viewer-next-btn" class="photo-nav-btn" aria-label="Próxima foto" title="Próxima foto">›</button>`
              : ''
          }
        </div>
        ${
          total > 1
            ? `<div class="photo-viewer-counter tabular">${activeIdx + 1} / ${total} ${isCurrentActive ? '• Atual' : ''}</div>`
            : ''
        }
        ${attributionLine ? `<div class="photo-viewer-attribution">${escapeHtml(attributionLine)}</div>` : ''}
        ${subtitle ? `<div class="photo-viewer-sub">${escapeHtml(subtitle)}</div>` : ''}
      </div>

      ${
        readOnly
          ? ''
          : `
            <div class="photo-viewer-actions">
              <label for="viewer-photo-file" class="btn btn-sm btn-primary">
                📷 ${currentPlayer.photoUrl ? 'Trocar foto' : 'Adicionar foto'}
              </label>
              <input type="file" id="viewer-photo-file" accept="image/*" hidden />
              ${
                hasPhoto && !isCurrentActive
                  ? `<button type="button" id="viewer-use-btn" class="btn btn-sm btn-accent">Usar esta foto</button>`
                  : ''
              }
              ${
                hasPhoto
                  ? `
                    <button type="button" id="viewer-resize-btn" class="btn btn-sm btn-secondary">Dimensionar</button>
                    <button type="button" id="viewer-remove-btn" class="btn btn-sm btn-danger-outline">Excluir</button>
                  `
                  : ''
              }
            </div>
          `
      }

      ${
        onOpenHistory
          ? `<button type="button" id="viewer-open-history-btn" class="btn btn-secondary" style="width:100%;">Ver Perfil e Histórico de Jogos</button>`
          : ''
      }
    `;
  };

  const { close } = createModalHost(modalRoot, currentPlayer.name, renderContent());

  const wireEvents = () => {
    const fileInput = modalRoot.querySelector('#viewer-photo-file');
    const resizeBtn = modalRoot.querySelector('#viewer-resize-btn');
    const removeBtn = modalRoot.querySelector('#viewer-remove-btn');
    const useBtn = modalRoot.querySelector('#viewer-use-btn');
    const prevBtn = modalRoot.querySelector('#viewer-prev-btn');
    const nextBtn = modalRoot.querySelector('#viewer-next-btn');
    const historyBtn = modalRoot.querySelector('#viewer-open-history-btn');

    const launchCropper = (source) => {
      openPhotoCropModal({
        modalRoot,
        source,
        onToast,
        onConfirm: async (croppedDataUrl) => {
          await onSavePhoto?.(croppedDataUrl);
        },
      });
    };

    prevBtn?.addEventListener('click', () => {
      if (entries.length <= 1) return;
      activeIdx = (activeIdx - 1 + entries.length) % entries.length;
      repaint();
    });

    nextBtn?.addEventListener('click', () => {
      if (entries.length <= 1) return;
      activeIdx = (activeIdx + 1) % entries.length;
      repaint();
    });

    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      launchCropper(file);
    });

    resizeBtn?.addEventListener('click', () => {
      const entry = entries[activeIdx];
      if (entry?.photoUrl) launchCropper(entry.photoUrl);
    });

    useBtn?.addEventListener('click', async () => {
      const entry = entries[activeIdx];
      if (!entry?.photoUrl || useBtn.disabled) return;
      useBtn.disabled = true;
      try {
        await onSavePhoto?.(entry.photoUrl);
        close();
      } finally {
        useBtn.disabled = false;
      }
    });

    removeBtn?.addEventListener('click', async () => {
      const entry = entries[activeIdx];
      if (!entry || removeBtn.disabled) return;
      removeBtn.disabled = true;
      try {
        if (onDeletePhoto && entry.id) {
          const updatedPlayer = await onDeletePhoto(entry.id);
          if (updatedPlayer) {
            currentPlayer = updatedPlayer;
            entries = buildEntries(currentPlayer);
            if (activeIdx >= entries.length) activeIdx = Math.max(0, entries.length - 1);
            repaint();
            return;
          }
        } else {
          await onSavePhoto?.('');
        }
        close();
      } finally {
        removeBtn.disabled = false;
      }
    });

    historyBtn?.addEventListener('click', () => {
      close();
      onOpenHistory();
    });
  };

  const repaint = () => {
    const bodyEl = modalRoot.querySelector('.modal-body');
    if (bodyEl) {
      bodyEl.innerHTML = renderContent();
      wireEvents();
    }
  };

  wireEvents();
}
