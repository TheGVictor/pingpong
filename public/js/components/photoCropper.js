import { escapeHtml, renderAvatar } from '../format.js';
import { createModalHost } from './modalHost.js';

const CROP_VIEW_SIZE = 260;
const EXPORT_SIZE = 280;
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
    saveBtn.disabled = true;
    const prevText = saveBtn.textContent;
    saveBtn.textContent = 'Salvando...';
    try {
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = EXPORT_SIZE;
      exportCanvas.height = EXPORT_SIZE;
      const exportCtx = exportCanvas.getContext('2d');
      renderImageToCanvas(exportCtx, EXPORT_SIZE, false);

      let dataUrl = exportCanvas.toDataURL('image/jpeg', 0.86);
      if (dataUrl.length > 240000) {
        dataUrl = exportCanvas.toDataURL('image/jpeg', 0.72);
      }

      await onConfirm?.(dataUrl);
      close();
    } catch {
      onToast?.(
        'Não foi possível exportar o recorte dessa URL externa. Escolha uma foto do aparelho.',
        true,
      );
      saveBtn.disabled = false;
      saveBtn.textContent = prevText;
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
  onSavePhoto,
  onOpenHistory,
  onToast,
}) {
  if (!player) return;

  const hasPhoto = Boolean(player.photoUrl);
  const { close } = createModalHost(
    modalRoot,
    player.name,
    `
      <div class="photo-viewer-stage">
        ${
          hasPhoto
            ? `<img src="${escapeHtml(player.photoUrl)}" alt="Foto de ${escapeHtml(player.name)}" class="photo-viewer-img" />`
            : `<div class="photo-viewer-empty">
                 ${renderAvatar(player, 'avatar-jumbo')}
                 <span class="photo-viewer-empty-text">Sem foto cadastrada ainda</span>
               </div>`
        }
        ${subtitle ? `<div class="photo-viewer-sub">${escapeHtml(subtitle)}</div>` : ''}
      </div>

      <div class="photo-viewer-actions">
        <label for="viewer-photo-file" class="btn btn-sm btn-primary">
          📷 ${hasPhoto ? 'Trocar foto' : 'Adicionar foto'}
        </label>
        <input type="file" id="viewer-photo-file" accept="image/*" hidden />
        ${
          hasPhoto
            ? `
              <button type="button" id="viewer-resize-btn" class="btn btn-sm btn-secondary">Dimensionar</button>
              <button type="button" id="viewer-remove-btn" class="btn btn-sm btn-danger-outline">Remover</button>
            `
            : ''
        }
      </div>

      ${
        onOpenHistory
          ? `<button type="button" id="viewer-open-history-btn" class="btn btn-secondary" style="width:100%;">Ver Perfil e Histórico de Jogos</button>`
          : ''
      }
    `,
  );

  const fileInput = modalRoot.querySelector('#viewer-photo-file');
  const resizeBtn = modalRoot.querySelector('#viewer-resize-btn');
  const removeBtn = modalRoot.querySelector('#viewer-remove-btn');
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

  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    launchCropper(file);
  });

  resizeBtn?.addEventListener('click', () => {
    if (player.photoUrl) launchCropper(player.photoUrl);
  });

  removeBtn?.addEventListener('click', async () => {
    if (removeBtn.disabled) return;
    removeBtn.disabled = true;
    try {
      await onSavePhoto?.('');
      close();
    } finally {
      removeBtn.disabled = false;
    }
  });

  historyBtn?.addEventListener('click', () => {
    close();
    onOpenHistory();
  });
}
