import { api } from '../api.js';
import { compareNamesPt, toNameKey } from '../domain.js';
import { escapeHtml, getFirstName, renderAvatar } from '../format.js';
import { createModalHost, setFormLoading } from './modalHost.js';
import { openPhotoCropModal } from './photoCropper.js';

/**
 * Mandatory first-entry modal asking for name and email (plus password if returning user has one).
 */
export function openAuthEntryModal({ modalRoot, onSuccess, onToast }) {
  const { close } = createModalHost(
    modalRoot,
    '🏓 Bem-vindo ao Campeonato',
    `
      <p style="margin:0;font-size:0.88rem;color:var(--text-secondary);">
        Para registrar placares com seu nome e editar seu perfil, informe seu nome e e-mail.
      </p>

      <form id="auth-entry-form" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field-group" id="auth-name-group">
          <label class="field-label" for="auth-name-input">Seu nome *</label>
          <input
            type="text"
            id="auth-name-input"
            class="input"
            required
            minlength="2"
            maxlength="50"
            autocomplete="name"
            placeholder="Ex.: Harlen Mendes"
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="auth-email-input">Seu e-mail *</label>
          <input
            type="email"
            id="auth-email-input"
            class="input"
            required
            maxlength="120"
            autocomplete="email"
            placeholder="Ex.: harlen@email.com"
          />
        </div>

        <details id="auth-password-details">
          <summary id="auth-password-summary" style="font-size:0.8rem;font-weight:700;color:var(--primary);cursor:pointer;">
            Já tenho senha / Definir senha agora (opcional)
          </summary>
          <div class="field-group" style="margin-top:8px;">
            <label class="field-label" for="auth-password-input">Senha</label>
            <input
              type="password"
              id="auth-password-input"
              class="input"
              minlength="4"
              maxlength="100"
              autocomplete="current-password"
              placeholder="Mínimo 4 caracteres (opcional no 1º acesso)"
            />
            <span style="font-size:0.74rem;color:var(--text-muted);">
              Você também pode criar ou alterar sua senha depois em Meu Perfil.
            </span>
          </div>
        </details>

        <div id="auth-entry-error" style="color:var(--loss);font-size:0.84rem;font-weight:600;display:none;"></div>

        <button type="submit" id="auth-submit-btn" class="btn btn-accent">
          Entrar no Campeonato
        </button>
      </form>
    `,
    { dismissible: false },
  );

  const form = modalRoot.querySelector('#auth-entry-form');
  const nameInput = modalRoot.querySelector('#auth-name-input');
  const emailInput = modalRoot.querySelector('#auth-email-input');
  const passwordDetails = modalRoot.querySelector('#auth-password-details');
  const passwordSummary = modalRoot.querySelector('#auth-password-summary');
  const passwordInput = modalRoot.querySelector('#auth-password-input');
  const errBox = modalRoot.querySelector('#auth-entry-error');
  const submitBtn = modalRoot.querySelector('#auth-submit-btn');

  if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
    nameInput.focus();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errBox.style.display = 'none';
    setFormLoading(form, true, { button: submitBtn, loadingText: 'Entrando…' });

    try {
      const res = await api.enterAuth({
        name: nameInput.value.trim(),
        email: emailInput.value.trim(),
        password: passwordInput.value,
      });
      close();
      onSuccess?.(res);
      const first = getFirstName(res.user?.name) || 'jogador';
      onToast?.(res.isNew ? `Bem-vindo, ${first}!` : `Olá de volta, ${first}!`);
    } catch (error) {
      setFormLoading(form, false, { button: submitBtn });
      errBox.textContent = error.message;
      errBox.style.display = 'block';

      if (error.requiresPassword) {
        passwordDetails.open = true;
        passwordSummary.textContent = 'Informe sua senha para entrar';
        passwordInput.required = true;
        nameInput.required = false;
        passwordInput.focus();
      }
    }
  });
}

/**
 * Logged-in user profile page for editing name, email, password, player link, and resized avatar photo.
 */
export function openMyProfileModal({
  modalRoot,
  cropModalRoot,
  user,
  state,
  onUserUpdated,
  onLogout,
  onToast,
  onClose,
}) {
  let photoUrl = user?.photoUrl || '';
  const players = Array.isArray(state?.players)
    ? [...state.players].sort((a, b) => compareNamesPt(a.name, b.name))
    : [];
  let linkedPlayerId = user?.linkedPlayerId ?? null;

  const findLinkedPlayer = () => players.find((p) => p.id === Number(linkedPlayerId)) || null;
  if (!photoUrl && findLinkedPlayer()?.photoUrl) {
    photoUrl = findLinkedPlayer().photoUrl;
  }

  const { close } = createModalHost(
    modalRoot,
    'Meu Perfil',
    `
      <form id="my-profile-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="photo-upload-row">
          <label for="my-profile-photo-file" class="avatar-edit-trigger" title="Alterar e redimensionar foto">
            <span id="my-profile-avatar-preview"></span>
            <span class="avatar-cam-badge" aria-hidden="true">📷</span>
          </label>
          <input type="file" id="my-profile-photo-file" accept="image/*" hidden />

          <div class="photo-upload-actions">
            <label for="my-profile-photo-file" class="btn btn-sm btn-secondary">
              Escolher foto
            </label>
            <button
              type="button"
              id="my-profile-resize-btn"
              class="btn btn-sm btn-secondary"
              style="${photoUrl ? '' : 'display:none;'}"
            >
              Dimensionar
            </button>
            <button
              type="button"
              id="my-profile-remove-photo-btn"
              class="btn btn-sm btn-danger-outline"
              style="${photoUrl ? '' : 'display:none;'}"
            >
              Remover
            </button>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="my-profile-name">Nome *</label>
          <input
            type="text"
            id="my-profile-name"
            class="input"
            required
            minlength="2"
            maxlength="50"
            value="${escapeHtml(user?.name || '')}"
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="my-profile-email">E-mail *</label>
          <input
            type="email"
            id="my-profile-email"
            class="input"
            required
            maxlength="120"
            value="${escapeHtml(user?.email || '')}"
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="my-profile-player-link">Jogador vinculado na Home</label>
          <select id="my-profile-player-link" class="select">
            <option value="">Nenhum (apenas minha conta)</option>
            ${players
              .map(
                (p) =>
                  `<option value="${p.id}" ${Number(linkedPlayerId) === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`,
              )
              .join('')}
          </select>
        </div>

        <label class="toggle-row" id="sync-player-toggle-row" style="${linkedPlayerId ? '' : 'display:none;'}">
          <div>
            <div style="font-weight:700;font-size:0.86rem;">Atualizar card do jogador vinculado</div>
            <div style="font-size:0.74rem;color:var(--text-muted);">
              Aplica meu nome e minha foto também na lista pública da Home
            </div>
          </div>
          <input type="checkbox" id="my-profile-sync-player" checked />
        </label>

        <hr style="border:none;border-top:1px solid var(--border);margin:2px 0;">

        <div class="field-group">
          <div style="font-weight:800;font-size:0.86rem;color:var(--text);">
            ${user?.hasPassword ? 'Alterar senha' : 'Criar senha de acesso (opcional)'}
          </div>
          ${
            !user?.hasPassword
              ? '<span style="font-size:0.74rem;color:var(--text-muted);">Você entrou apenas com nome e e-mail. Defina uma senha abaixo se quiser proteger sua conta.</span>'
              : ''
          }
        </div>

        ${
          user?.hasPassword
            ? `
              <div class="field-group">
                <label class="field-label" for="my-profile-current-pass">Senha atual</label>
                <input
                  type="password"
                  id="my-profile-current-pass"
                  class="input"
                  autocomplete="current-password"
                  placeholder="Digite sua senha atual para alterar"
                />
              </div>
            `
            : ''
        }

        <div class="filter-row">
          <div class="field-group">
            <label class="field-label" for="my-profile-new-pass">Nova senha</label>
            <input
              type="password"
              id="my-profile-new-pass"
              class="input"
              minlength="4"
              maxlength="100"
              autocomplete="new-password"
              placeholder="Deixe vazio para manter"
            />
          </div>
          <div class="field-group">
            <label class="field-label" for="my-profile-confirm-pass">Confirmar senha</label>
            <input
              type="password"
              id="my-profile-confirm-pass"
              class="input"
              minlength="4"
              maxlength="100"
              autocomplete="new-password"
              placeholder="Repita a nova senha"
            />
          </div>
        </div>

        <div id="my-profile-error" style="color:var(--loss);font-size:0.84rem;font-weight:600;display:none;"></div>

        <div class="modal-actions">
          <button type="button" id="my-profile-cancel-btn" class="btn btn-secondary">Cancelar</button>
          <button type="submit" id="my-profile-save-btn" class="btn btn-primary">Salvar Perfil</button>
        </div>

        <button type="button" id="my-profile-logout-btn" class="btn btn-danger-outline" style="width:100%;">
          Sair / Trocar conta
        </button>
      </form>
    `,
    { onClose },
  );

  const form = modalRoot.querySelector('#my-profile-form');
  const avatarPreview = modalRoot.querySelector('#my-profile-avatar-preview');
  const fileInput = modalRoot.querySelector('#my-profile-photo-file');
  const resizeBtn = modalRoot.querySelector('#my-profile-resize-btn');
  const removeBtn = modalRoot.querySelector('#my-profile-remove-photo-btn');
  const nameInput = modalRoot.querySelector('#my-profile-name');
  const emailInput = modalRoot.querySelector('#my-profile-email');
  const linkSelect = modalRoot.querySelector('#my-profile-player-link');
  const syncToggleRow = modalRoot.querySelector('#sync-player-toggle-row');
  const syncCheckbox = modalRoot.querySelector('#my-profile-sync-player');
  const errBox = modalRoot.querySelector('#my-profile-error');
  const saveBtn = modalRoot.querySelector('#my-profile-save-btn');

  const syncPreview = () => {
    const linked = findLinkedPlayer();
    avatarPreview.innerHTML = renderAvatar(
      {
        name: nameInput.value.trim() || user?.name || 'EU',
        color: linked?.color || '#0f3d7a',
        photoUrl,
      },
      'avatar-xl',
    );
    resizeBtn.style.display = photoUrl ? '' : 'none';
    removeBtn.style.display = photoUrl ? '' : 'none';
  };

  syncPreview();
  nameInput.addEventListener('input', syncPreview);

  const originalLinkedId = user?.linkedPlayerId ? Number(user.linkedPlayerId) : null;
  linkSelect.addEventListener('change', () => {
    linkedPlayerId = linkSelect.value ? Number(linkSelect.value) : null;
    syncToggleRow.style.display = linkedPlayerId ? '' : 'none';
    if (linkedPlayerId && syncCheckbox) {
      const targetPlayer = findLinkedPlayer();
      const sameExisting = originalLinkedId && linkedPlayerId === originalLinkedId;
      const sameName = targetPlayer && toNameKey(targetPlayer.name) === toNameKey(nameInput.value);
      syncCheckbox.checked = Boolean(sameExisting || sameName);
    }
    syncPreview();
  });

  const openCropWithSource = (src) => {
    openPhotoCropModal({
      modalRoot: cropModalRoot || modalRoot,
      source: src,
      onToast,
      onConfirm: (croppedDataUrl) => {
        photoUrl = croppedDataUrl;
        syncPreview();
      },
    });
  };

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    openCropWithSource(file);
  });

  resizeBtn.addEventListener('click', () => {
    if (photoUrl) openCropWithSource(photoUrl);
  });

  removeBtn.addEventListener('click', () => {
    photoUrl = '';
    syncPreview();
  });

  modalRoot.querySelector('#my-profile-cancel-btn').addEventListener('click', close);

  modalRoot.querySelector('#my-profile-logout-btn').addEventListener('click', async () => {
    await api.logout();
    close();
    onLogout?.();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errBox.style.display = 'none';

    const newPassword = modalRoot.querySelector('#my-profile-new-pass').value;
    const confirmPass = modalRoot.querySelector('#my-profile-confirm-pass').value;
    const currentPassword = modalRoot.querySelector('#my-profile-current-pass')?.value || '';

    if (newPassword && newPassword !== confirmPass) {
      errBox.textContent = 'A nova senha e a confirmação não coincidem.';
      errBox.style.display = 'block';
      return;
    }

    setFormLoading(form, true, { button: saveBtn, loadingText: 'Salvando…' });
    try {
      const res = await api.updateProfile({
        name: nameInput.value.trim(),
        email: emailInput.value.trim(),
        photoUrl,
        linkedPlayerId: linkedPlayerId || null,
        syncPlayerProfile: Boolean(linkedPlayerId && syncCheckbox.checked),
        currentPassword,
        newPassword,
      });
      close();
      onUserUpdated?.(res);
      if (res?.playerSyncError) {
        onToast?.(res.playerSyncError, true);
      } else {
        onToast?.('Perfil atualizado!');
      }
    } catch (error) {
      errBox.textContent = error.message;
      errBox.style.display = 'block';
      setFormLoading(form, false, { button: saveBtn });
    }
  });
}
