import { escapeHtml } from '../format.js';

/**
 * Parse a raw scoreboard string into a non-negative integer, `null` when blank, or `NaN`.
 */
export function parseScoreValue(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isInteger(num) && num >= 0 ? num : Number.NaN;
}

/**
 * Render the shared live scoreboard markup with large numeric inputs and thumb-friendly - / + buttons.
 */
export function renderLiveScoreBoard({
  prefix = '',
  hintId = `${prefix}score-rule-hint`,
  score1Raw = '',
  score2Raw = '',
} = {}) {
  const input1Id = `${prefix}score-input-1`;
  const input2Id = `${prefix}score-input-2`;
  const label1Id = `${prefix}score-label-1`;
  const label2Id = `${prefix}score-label-2`;
  const minus1Id = `${prefix}score-minus-1`;
  const plus1Id = `${prefix}score-plus-1`;
  const minus2Id = `${prefix}score-minus-2`;
  const plus2Id = `${prefix}score-plus-2`;
  const resetId = `${prefix}score-reset-btn`;

  return `
    <div class="simple-score-board">
      <div class="simple-score-grid">
        <div class="simple-score-col">
          <label class="simple-score-name" for="${input1Id}" id="${label1Id}"></label>
          <input
            type="number"
            inputmode="numeric"
            min="0"
            max="99"
            id="${input1Id}"
            class="simple-score-input tabular"
            placeholder="0"
            value="${escapeHtml(score1Raw)}"
          />
          <div class="simple-score-stepper">
            <button
              type="button"
              id="${minus1Id}"
              class="score-step-btn is-minus"
              aria-label="Remover 1 ponto do lado 1"
              title="Remover 1 ponto"
            >−</button>
            <button
              type="button"
              id="${plus1Id}"
              class="score-step-btn is-plus"
              aria-label="Adicionar 1 ponto ao lado 1"
              title="Adicionar 1 ponto"
            >+</button>
          </div>
        </div>

        <span class="simple-score-x" aria-hidden="true">×</span>

        <div class="simple-score-col">
          <label class="simple-score-name" for="${input2Id}" id="${label2Id}"></label>
          <input
            type="number"
            inputmode="numeric"
            min="0"
            max="99"
            id="${input2Id}"
            class="simple-score-input tabular"
            placeholder="0"
            value="${escapeHtml(score2Raw)}"
          />
          <div class="simple-score-stepper">
            <button
              type="button"
              id="${minus2Id}"
              class="score-step-btn is-minus"
              aria-label="Remover 1 ponto do lado 2"
              title="Remover 1 ponto"
            >−</button>
            <button
              type="button"
              id="${plus2Id}"
              class="score-step-btn is-plus"
              aria-label="Adicionar 1 ponto ao lado 2"
              title="Adicionar 1 ponto"
            >+</button>
          </div>
        </div>
      </div>

      <div class="simple-score-meta-row">
        <div class="simple-score-hint" id="${hintId}"></div>
        <button type="button" id="${resetId}" class="score-reset-btn" hidden>↺ Zerar</button>
      </div>
    </div>
  `;
}

/**
 * Wire numeric inputs, +/- real-time point buttons, reset, and swap helpers inside a match modal.
 */
export function wireLiveScoreBoard({
  modalRoot,
  prefix = '',
  initialScore1 = '',
  initialScore2 = '',
  onChange,
}) {
  const input1 = modalRoot.querySelector(`#${prefix}score-input-1`);
  const input2 = modalRoot.querySelector(`#${prefix}score-input-2`);
  const minus1 = modalRoot.querySelector(`#${prefix}score-minus-1`);
  const plus1 = modalRoot.querySelector(`#${prefix}score-plus-1`);
  const minus2 = modalRoot.querySelector(`#${prefix}score-minus-2`);
  const plus2 = modalRoot.querySelector(`#${prefix}score-plus-2`);
  const resetBtn = modalRoot.querySelector(`#${prefix}score-reset-btn`);

  let raw1 = String(initialScore1 ?? '');
  let raw2 = String(initialScore2 ?? '');

  const syncControls = () => {
    const n1 = parseScoreValue(raw1);
    const n2 = parseScoreValue(raw2);
    if (minus1) minus1.disabled = !(Number.isInteger(n1) && n1 > 0);
    if (minus2) minus2.disabled = !(Number.isInteger(n2) && n2 > 0);
    if (plus1) plus1.disabled = Number.isInteger(n1) && n1 >= 99;
    if (plus2) plus2.disabled = Number.isInteger(n2) && n2 >= 99;
    if (resetBtn) resetBtn.hidden = raw1 === '' && raw2 === '';

    const hasBothNums = Number.isInteger(n1) && Number.isInteger(n2);
    input1?.classList?.toggle?.('is-leading', Boolean(hasBothNums && n1 > n2));
    input2?.classList?.toggle?.('is-leading', Boolean(hasBothNums && n2 > n1));
  };

  const applyAndNotify = () => {
    if (input1) input1.value = raw1;
    if (input2) input2.value = raw2;
    syncControls();
    onChange?.(raw1, raw2);
  };

  const stepSide = (side, delta) => {
    const cur1 = parseScoreValue(raw1);
    const cur2 = parseScoreValue(raw2);
    const base1 = Number.isInteger(cur1) ? cur1 : 0;
    const base2 = Number.isInteger(cur2) ? cur2 : 0;

    if (side === 1) {
      const next = Math.max(0, Math.min(99, base1 + delta));
      raw1 = String(next);
      if (raw2 === '' && delta > 0) {
        raw2 = '0';
      }
    } else {
      const next = Math.max(0, Math.min(99, base2 + delta));
      raw2 = String(next);
      if (raw1 === '' && delta > 0) {
        raw1 = '0';
      }
    }
    applyAndNotify();
  };

  input1?.addEventListener('input', () => {
    raw1 = input1.value;
    syncControls();
    onChange?.(raw1, raw2);
  });

  input2?.addEventListener('input', () => {
    raw2 = input2.value;
    syncControls();
    onChange?.(raw1, raw2);
  });

  minus1?.addEventListener('click', () => stepSide(1, -1));
  plus1?.addEventListener('click', () => stepSide(1, 1));
  minus2?.addEventListener('click', () => stepSide(2, -1));
  plus2?.addEventListener('click', () => stepSide(2, 1));

  resetBtn?.addEventListener('click', () => {
    raw1 = '';
    raw2 = '';
    applyAndNotify();
  });

  syncControls();

  return {
    getScores() {
      return [parseScoreValue(raw1), parseScoreValue(raw2)];
    },
    getRawScores() {
      return [raw1, raw2];
    },
    swapScores() {
      const prev1 = raw1;
      raw1 = raw2;
      raw2 = prev1;
      if (input1) input1.value = raw1;
      if (input2) input2.value = raw2;
      syncControls();
    },
    syncControls,
  };
}
