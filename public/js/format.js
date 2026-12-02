import { AVATAR_COLORS, DEFAULT_SETTINGS, validateMatchInput } from './domain.js';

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

export function formatDateTime(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDiff(diff) {
  if (diff > 0) return `+${diff}`;
  return String(diff);
}

export function renderAvatar(player, sizeClass = '') {
  const color = /^#[0-9a-fA-F]{6}$/.test(player?.color || '') ? player.color : '#0f4c81';
  const initials = getInitials(player?.name);
  return `<span class="avatar ${sizeClass}" style="background:${color}">${escapeHtml(initials)}</span>`;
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
