import { escapeHtml } from '../format.js';
import { buildMarqueeHeadlines } from '../facts.js';

const ROTATE_INTERVAL_MS = 6200;
const INITIAL_REVEALED_COUNT = 8;

/**
 * Render and manage the persistent sports-ticker marquee bar right under the header.
 */
export function createMarqueeController({ container, onSelectFact, onOpenAllFacts }) {
  let lastDigest = '';
  let lastStatusHtml = '';
  let cycleOffset = 0;
  let currentStatus = {
    status: 'live',
    transport: 'poll',
    label: 'Ao vivo',
    detail: 'Sincronização automática ativa.',
  };
  let currentFacts = [];

  function renderStatusBadge() {
    const pill = container.querySelector('#live-status-pill');
    if (!pill) return;

    pill.className = `live-status-pill is-${currentStatus.status || 'live'}`;
    pill.title = currentStatus.detail || currentStatus.label;

    const nextHtml = `<span class="live-dot" aria-hidden="true"></span><span>${escapeHtml(currentStatus.label)}</span>`;
    if (nextHtml !== lastStatusHtml) {
      pill.innerHTML = nextHtml;
      lastStatusHtml = nextHtml;
    }
  }

  function setStatus(statusInfo) {
    if (!statusInfo) return;
    currentStatus = statusInfo;
    if (container.querySelector('#live-status-pill')) {
      renderStatusBadge();
    }
  }

  function paintTrack() {
    const headlines = buildMarqueeHeadlines(currentFacts, { maxItems: 8, offset: cycleOffset });
    const digest = `${cycleOffset}|${headlines.map((h) => `${h.id}:${h.text}`).join('|')}`;

    if (container.innerHTML && digest === lastDigest) {
      renderStatusBadge();
      return;
    }
    lastDigest = digest;
    lastStatusHtml = '';

    const itemsMarkup = headlines
      .map(
        (item) => `
          <button
            type="button"
            class="marquee-item"
            data-marquee-fact="${escapeHtml(item.id)}"
            title="Toque para ver detalhes"
          >
            <span aria-hidden="true">${escapeHtml(item.emoji)}</span>
            <span>${escapeHtml(item.text)}</span>
          </button>
        `,
      )
      .join('<span class="marquee-sep" aria-hidden="true">•</span>');

    const durationSec = Math.max(
      22,
      Math.min(72, Math.round(headlines.reduce((sum, i) => sum + i.text.length, 0) * 0.14)),
    );

    container.innerHTML = `
      <div class="live-marquee-inner">
        <button type="button" id="live-status-pill" class="live-status-pill is-${currentStatus.status || 'live'}" title="${escapeHtml(currentStatus.detail || '')}"></button>
        <div class="marquee-viewport" aria-label="Destaques do campeonato">
          <div class="marquee-track" style="--marquee-duration:${durationSec}s">
            <div class="marquee-group">${itemsMarkup}</div>
            <div class="marquee-group" aria-hidden="true">${itemsMarkup}</div>
          </div>
        </div>
      </div>
    `;

    renderStatusBadge();

    container.querySelector('#live-status-pill').addEventListener('click', () => {
      onOpenAllFacts?.(currentFacts);
    });

    container.querySelectorAll('[data-marquee-fact]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const matchFact = currentFacts.find((f) => f.id === btn.dataset.marqueeFact);
        if (matchFact) {
          onSelectFact?.(matchFact);
        } else {
          onOpenAllFacts?.(currentFacts);
        }
      });
    });

    const track = container.querySelector('.marquee-track');
    if (track && currentFacts.length > 8) {
      track.addEventListener(
        'animationiteration',
        () => {
          const poolLen = Math.max(1, currentFacts.length - 2);
          cycleOffset = (cycleOffset + 6) % poolLen;
          paintTrack();
        },
        { once: true },
      );
    }
  }

  function render(facts = []) {
    const prevTopId = currentFacts[0]?.id;
    currentFacts = facts;
    if (facts[0]?.id !== prevTopId) {
      cycleOffset = 0;
    }
    paintTrack();
  }

  return {
    render,
    setStatus,
  };
}

/**
 * Interactive auto-rotating "Fatos da Mesa" flash cards placed at the top of the home view.
 * Reveals additional resenha pack phrases gradually over time so they trickle in naturally.
 */
export function createFlashCardsController({ onOpenPlayer, onOpenAllFacts, isPaused }) {
  let hostEl = null;
  let allFacts = [];
  let revealedCount = 0;
  let activeIndex = 0;
  let timerTicks = 0;
  let timer = null;
  let touchStartX = null;
  let lastFactsDigest = '';

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function startTimer() {
    stopTimer();
    if (allFacts.length <= 1) return;
    timer = setInterval(() => {
      if (document.hidden || isPaused?.() || !hostEl || !hostEl.isConnected) return;
      timerTicks += 1;
      // Unlock one more resenha phrase every 2 rotations so news gradually expands over time
      if (timerTicks % 2 === 0 && revealedCount < allFacts.length) {
        revealedCount += 1;
      }
      const span = Math.max(1, revealedCount);
      activeIndex = (activeIndex + 1) % span;
      paintCard();
    }, ROTATE_INTERVAL_MS);
  }

  function step(delta) {
    if (allFacts.length <= 1) return;
    if (delta > 0 && activeIndex >= revealedCount - 1 && revealedCount < allFacts.length) {
      revealedCount += 1;
    }
    const span = Math.max(1, revealedCount);
    activeIndex = (activeIndex + delta + span) % span;
    paintCard();
    startTimer();
  }

  function paintCard() {
    if (!hostEl) return;
    if (allFacts.length === 0 || revealedCount === 0) {
      hostEl.innerHTML = '';
      return;
    }

    if (activeIndex >= revealedCount) activeIndex = 0;
    const fact = allFacts[activeIndex];

    hostEl.innerHTML = `
      <section class="flashcard-shell tone-${escapeHtml(fact.tone || 'news')}" aria-label="Fatos engraçados do campeonato">
        <div class="flashcard-top">
          <div class="flashcard-badges">
            <span class="flashcard-tag">
              <span aria-hidden="true">${escapeHtml(fact.emoji)}</span>
              <span>${escapeHtml(fact.category)}</span>
            </span>
            <span class="flashcard-headline">${escapeHtml(fact.headline)}</span>
          </div>

          <div class="flashcard-controls">
            <span class="flashcard-counter tabular">${activeIndex + 1}/${revealedCount}</span>
            <button type="button" class="flashcard-nav-btn" data-flash-prev aria-label="Fato anterior">‹</button>
            <button type="button" class="flashcard-nav-btn" data-flash-next aria-label="Próximo fato">›</button>
          </div>
        </div>

        <button
          type="button"
          class="flashcard-body"
          data-flash-action
          title="${fact.focusTeamKey ? 'Ver detalhes da dupla' : fact.focusPlayerId ? 'Ver perfil do jogador' : 'Ver todos os fatos'}"
        >
          <span class="flashcard-text">${escapeHtml(fact.text)}</span>
          <span class="flashcard-cta">
            ${fact.focusTeamKey ? 'Ver dupla ›' : fact.focusPlayerId ? 'Ver perfil ›' : 'Todos os fatos ›'}
          </span>
        </button>

        <div class="flashcard-footer">
          <div class="flashcard-progress" aria-hidden="true">
            <div class="flashcard-progress-fill" style="animation-duration:${ROTATE_INTERVAL_MS}ms"></div>
          </div>
          <button type="button" class="flashcard-all-btn" data-flash-all>
            Ver todos (${allFacts.length})
          </button>
        </div>
      </section>
    `;

    const shell = hostEl.querySelector('.flashcard-shell');
    hostEl.querySelector('[data-flash-prev]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      step(-1);
    });
    hostEl.querySelector('[data-flash-next]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      step(1);
    });
    hostEl.querySelector('[data-flash-all]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      onOpenAllFacts?.(allFacts);
    });
    hostEl.querySelector('[data-flash-action]')?.addEventListener('click', () => {
      if (fact.focusTeamKey || fact.focusPlayerId) {
        onOpenPlayer?.(fact.focusPlayerId, fact);
      } else {
        onOpenAllFacts?.(allFacts);
      }
    });

    shell.addEventListener(
      'touchstart',
      (e) => {
        touchStartX = e.touches?.[0]?.clientX ?? null;
      },
      { passive: true },
    );
    shell.addEventListener(
      'touchend',
      (e) => {
        if (touchStartX === null) return;
        const endX = e.changedTouches?.[0]?.clientX ?? touchStartX;
        const diff = endX - touchStartX;
        touchStartX = null;
        if (Math.abs(diff) > 40) {
          step(diff < 0 ? 1 : -1);
        }
      },
      { passive: true },
    );
  }

  function update({ container, nextFacts, jumpToFresh = false }) {
    hostEl = container;
    const nextDigest = (nextFacts || []).map((f) => `${f.id}:${f.text}`).join('|');
    if (hostEl.innerHTML && nextDigest === lastFactsDigest && !jumpToFresh) {
      return;
    }
    lastFactsDigest = nextDigest;

    const prevTopId = allFacts[0]?.id;
    const prevCurrentId = allFacts[activeIndex]?.id;
    allFacts = nextFacts || [];

    if (revealedCount === 0) {
      revealedCount = Math.min(allFacts.length, INITIAL_REVEALED_COUNT);
    } else {
      revealedCount = Math.min(allFacts.length, Math.max(INITIAL_REVEALED_COUNT, revealedCount));
    }

    if (jumpToFresh || !prevCurrentId || (allFacts[0]?.id && allFacts[0].id !== prevTopId && prevTopId)) {
      activeIndex = 0;
    } else {
      const keptIdx = allFacts.findIndex((f) => f.id === prevCurrentId);
      if (keptIdx >= 0 && keptIdx < revealedCount) activeIndex = keptIdx;
      else if (activeIndex >= revealedCount) activeIndex = 0;
    }

    paintCard();
    startTimer();
  }

  return {
    update,
    destroy: stopTimer,
  };
}
