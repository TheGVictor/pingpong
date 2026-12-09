import {
  AVATAR_COLORS,
  DEFAULT_SETTINGS,
  sanitizePhotoUrl,
  validateMatchInput,
} from './domain.js';

export { AVATAR_COLORS };

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

export function getInitials(name) {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function getShortName(name) {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length <= 1) return name || '';
  return `${parts[0]} ${parts[1][0]}.`;
}

const DATE_TIME_FORMATTER = (() => {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return null;
  }
})();
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function formatDateTime(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  if (DATE_TIME_FORMATTER) return DATE_TIME_FORMATTER.format(date);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatAddedTimestamp(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const dd = pad(date.getDate());
  const mo = pad(date.getMonth() + 1);
  return `às ${hh}h${mm}min, ${dd}/${mo}`;
}

export function getFirstName(name) {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return parts[0] || '';
}

export function formatDiff(diff) {
  if (diff > 0) return `+${diff}`;
  return String(diff);
}

export function renderAvatar(player, sizeClass = '') {
  const color = HEX_COLOR_RE.test(player?.color || '') ? player.color : '#0f4c81';
  const initials = getInitials(player?.name);
  const checked = sanitizePhotoUrl(player?.photoUrl || '');

  if (checked.valid && checked.photoUrl) {
    return `
      <span class="avatar avatar-has-photo ${sizeClass}" style="background:${color}">
        <img
          class="avatar-img"
          src="${escapeHtml(checked.photoUrl)}"
          alt="${escapeHtml(player?.name || 'Foto')}"
          loading="lazy"
        />
      </span>
    `;
  }

  return `<span class="avatar ${sizeClass}" style="background:${color}">${escapeHtml(initials)}</span>`;
}

/**
 * Resize and center-crop an image File to a square 240x240 JPEG/WebP data URL.
 */
export function compressAvatarFile(file, size = 240) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Selecione um arquivo de imagem válido.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagem não suportado.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

        let dataUrl = canvas.toDataURL('image/webp', 0.82);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Client-side match validation reusing the exact shared domain rules.
 */
export function evaluateMatchPreview({ player1Id, player2Id, score1, score2, settings = DEFAULT_SETTINGS }) {
  const res = validateMatchInput({ player1Id, player2Id, score1, score2, settings });
  if (res.valid) {
    return { valid: true, winnerId: res.winnerId };
  }
  return res;
}
