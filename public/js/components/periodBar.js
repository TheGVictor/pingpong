import { escapeHtml } from '../format.js';

/**
 * Render the mutually exclusive period filter pills (Global | Dia | Semana | Mês)
 * with prev/next arrows whenever a non-global period is active, plus optional ranking sort pills.
 */
export function renderPeriodBar({
  container,
  bounds,
  onSelectPeriod,
  onStepOffset,
  sortOptions = null,
  sortMode = 'points',
  onSelectSort = null,
}) {
  if (!container || !bounds) return;

  const isGlobal = bounds.period === 'global';
  const pills = [
    { id: 'global', label: 'Global' },
    { id: 'day', label: 'Dia' },
    { id: 'week', label: 'Semana' },
    { id: 'month', label: 'Mês' },
  ];

  const sortHtml =
    Array.isArray(sortOptions) && sortOptions.length > 0
      ? `
        <div class="sort-pills-row" role="tablist" aria-label="Ordenar jogadores por">
          ${sortOptions
            .map(
              (opt) => `
                <button
                  type="button"
                  role="tab"
                  aria-selected="${sortMode === opt.id ? 'true' : 'false'}"
                  class="sort-pill ${sortMode === opt.id ? 'is-active' : ''}"
                  data-sort-pill="${escapeHtml(opt.id)}"
                >
                  ${escapeHtml(opt.label)}
                </button>
              `,
            )
            .join('')}
        </div>
      `
      : '';

  container.hidden = false;
  container.innerHTML = `
    <div class="period-top-row">
      <div class="period-pills-row" role="tablist" aria-label="Filtrar campeonato por período">
        ${pills
          .map(
            (p) => `
              <button
                type="button"
                role="tab"
                aria-selected="${bounds.period === p.id ? 'true' : 'false'}"
                class="period-pill ${bounds.period === p.id ? 'is-active' : ''}"
                data-period-pill="${p.id}"
              >
                ${escapeHtml(p.label)}
              </button>
            `,
          )
          .join('')}
      </div>
      ${
        !isGlobal
          ? `
            <div class="period-stepper" aria-label="Navegar período">
              <button
                type="button"
                class="period-step-btn"
                data-period-step="-1"
                aria-label="Período anterior"
                title="Anterior"
              >‹</button>
              <span class="period-step-label tabular">${escapeHtml(bounds.label)}</span>
              <button
                type="button"
                class="period-step-btn"
                data-period-step="1"
                aria-label="Próximo período"
                title="Próximo"
                ${bounds.canGoNext ? '' : 'disabled'}
              >›</button>
            </div>
          `
          : ''
      }
    </div>
    ${sortHtml}
  `;

  container.querySelectorAll('[data-period-pill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onSelectPeriod?.(btn.dataset.periodPill);
    });
  });

  container.querySelectorAll('[data-period-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      onStepOffset?.(Number(btn.dataset.periodStep));
    });
  });

  container.querySelectorAll('[data-sort-pill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onSelectSort?.(btn.dataset.sortPill);
    });
  });
}
