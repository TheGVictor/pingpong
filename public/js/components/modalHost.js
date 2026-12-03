import { escapeHtml } from '../format.js';

let savedScrollY = 0;

function syncBodyScrollLock() {
  const anyOpen = Array.from(document.querySelectorAll('.modal-backdrop')).some((el) => !el.hidden);

  if (anyOpen && !document.body.classList.contains('modal-open')) {
    savedScrollY = window.scrollY || window.pageYOffset || 0;
    document.body.style.top = `-${savedScrollY}px`;
    document.body.classList.add('modal-open');
    document.documentElement.classList.add('modal-open');
  } else if (!anyOpen && document.body.classList.contains('modal-open')) {
    document.body.classList.remove('modal-open');
    document.documentElement.classList.remove('modal-open');
    document.body.style.top = '';
    window.scrollTo(0, savedScrollY);
  }
}

/**
 * Render a shared mobile-friendly bottom-sheet / dialog with background scroll locking.
 */
export function createModalHost(
  modalRoot,
  title,
  bodyHtml,
  { onClose, dismissible = true } = {},
) {
  if (typeof modalRoot._cleanupHost === 'function') {
    modalRoot._cleanupHost();
    modalRoot._cleanupHost = null;
  }

  modalRoot.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-title-el-${escapeHtml(modalRoot.id || 'main')}">
      <div class="modal-header">
        <h2 id="modal-title-el-${escapeHtml(modalRoot.id || 'main')}" class="modal-title">${escapeHtml(title)}</h2>
        ${
          dismissible
            ? '<button type="button" class="icon-btn" id="modal-close-btn" aria-label="Fechar">✕</button>'
            : ''
        }
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  `;
  modalRoot.hidden = false;
  syncBodyScrollLock();

  const onKeyDown = (event) => {
    if (dismissible && event.key === 'Escape') {
      close();
    }
  };

  const onBackdropTouchMove = (event) => {
    if (event.target === modalRoot) {
      event.preventDefault();
    }
  };

  const cleanup = () => {
    document.removeEventListener('keydown', onKeyDown);
    modalRoot.removeEventListener('touchmove', onBackdropTouchMove);
  };

  const close = () => {
    modalRoot.hidden = true;
    modalRoot.innerHTML = '';
    if (typeof modalRoot._cleanupHost === 'function') {
      modalRoot._cleanupHost();
      modalRoot._cleanupHost = null;
    }
    syncBodyScrollLock();
    onClose?.();
  };

  modalRoot._cleanupHost = cleanup;
  document.addEventListener('keydown', onKeyDown);
  modalRoot.addEventListener('touchmove', onBackdropTouchMove, { passive: false });

  if (dismissible) {
    modalRoot.querySelector('#modal-close-btn')?.addEventListener('click', close);
    modalRoot.onclick = (event) => {
      if (event.target === modalRoot) close();
    };
  } else {
    modalRoot.onclick = null;
  }

  return { close };
}
