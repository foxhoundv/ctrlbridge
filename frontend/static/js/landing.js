// Landing screen: brand -> model picker shown before the Wing Remote entry flow.
(function () {
  const STORAGE_KEY = 'ctrlbridge-mixer';
  const FIRST_RUN_KEY = 'ctrlbridge-mixer-picked';
  const registry = () => window.MIXER_REGISTRY || [];

  function findModel(brandId, modelId) {
    const brand = registry().find((b) => b.id === brandId);
    const model = brand && brand.models.find((m) => m.id === modelId);
    return brand && model ? { brand, model } : null;
  }

  function readSavedChoice(storage) {
    try {
      const saved = JSON.parse(storage.getItem(STORAGE_KEY) || 'null');
      const found = saved && findModel(saved.brand, saved.model);
      return found && found.model.enabled ? saved : null;
    } catch (_err) {
      return null;
    }
  }

  function saveChoice(storage, brandId, modelId) {
    const found = findModel(brandId, modelId);
    if (!found || !found.model.enabled) return false;
    try { storage.setItem(STORAGE_KEY, JSON.stringify({ brand: brandId, model: modelId })); } catch (_err) {}
    return true;
  }

  // Returning users (saved choice) and users who already have an auth session skip the picker.
  function shouldShowLanding(storage) {
    if (readSavedChoice(storage)) return false;
    try { if (storage.getItem('auth_token')) return false; } catch (_err) {}
    return true;
  }

  const api = { STORAGE_KEY, findModel, readSavedChoice, saveChoice, shouldShowLanding };
  window.CtrlLanding = api;

  const root = document.documentElement;
  try {
    const theme = localStorage.getItem('wing-theme');
    if (theme === 'light' || theme === 'mid') root.classList.add(theme);
  } catch (_err) {}
  if (shouldShowLanding(localStorage)) root.classList.add('landing-active');

  function setInert(on) {
    Array.from(document.body.children).forEach((el) => {
      if (el.id === 'landingShell') return;
      if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert');
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const shell = document.getElementById('landingShell');
    if (!shell) return;
    const brandSel = document.getElementById('landingBrand');
    const modelSel = document.getElementById('landingModel');
    const img = document.getElementById('landingPreviewImg');
    const caption = document.getElementById('landingPreviewCaption');
    const status = document.getElementById('landingStatus');
    const go = document.getElementById('landingContinue');
    const cancel = document.getElementById('landingCancel');
    const emptyImage = '/static/images/landing/generic-mixer.svg';
    let opener = null;

    function setPreview(model, text) {
      img.src = model ? model.image : emptyImage;
      img.alt = model ? model.alt : 'Placeholder illustration of a mixer';
      caption.textContent = text;
    }

    function fillBrands() {
      brandSel.innerHTML = '<option value="">Select a brand…</option>';
      registry().forEach((b) => brandSel.add(new Option(b.name, b.id)));
    }

    function fillModels() {
      const brand = registry().find((b) => b.id === brandSel.value);
      modelSel.innerHTML = '<option value="">Select a model…</option>';
      modelSel.disabled = !brand;
      (brand ? brand.models : []).forEach((m) => {
        const opt = new Option(m.enabled ? m.name : `${m.name} (coming soon)`, m.id);
        opt.disabled = !m.enabled;
        modelSel.add(opt);
      });
      updateSelection();
    }

    function updateSelection() {
      const found = findModel(brandSel.value, modelSel.value);
      go.disabled = !(found && found.model.enabled);
      if (found) {
        setPreview(found.model, `${found.brand.name} ${found.model.name}`);
        status.textContent = `${found.brand.name} ${found.model.name} selected.`;
      } else {
        setPreview(null, brandSel.value ? 'Now choose a model' : 'Choose your brand and model');
        status.textContent = '';
      }
    }

    function show(canCancel) {
      opener = document.activeElement;
      brandSel.value = '';
      fillModels();
      cancel.hidden = !canCancel;
      root.classList.add('landing-active');
      shell.removeAttribute('aria-hidden');
      setInert(true);
      brandSel.focus();
    }

    function hide() {
      root.classList.remove('landing-active');
      shell.setAttribute('aria-hidden', 'true');
      setInert(false);
      window.dispatchEvent(new Event('resize'));
      if (typeof focusAuthPrimaryField === 'function' && document.body.classList.contains('auth-active')) {
        focusAuthPrimaryField();
      } else if (opener && opener.focus) {
        opener.focus();
      }
    }

    function launch() {
      if (!saveChoice(localStorage, brandSel.value, modelSel.value)) return;
      try { sessionStorage.setItem(FIRST_RUN_KEY, '1'); } catch (_err) {}
      hide();
    }

    // A server with no accounts is a fresh install: ask for the mixer even if this
    // browser remembers a choice from an earlier install.
    api.promptFirstRun = function () {
      try { if (sessionStorage.getItem(FIRST_RUN_KEY)) return; } catch (_err) {}
      if (!root.classList.contains('landing-active')) show(false);
    };

    fillBrands();
    fillModels();
    brandSel.addEventListener('change', fillModels);
    modelSel.addEventListener('change', updateSelection);
    go.addEventListener('click', launch);
    cancel.addEventListener('click', hide);
    shell.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !cancel.hidden) hide(); });
    document.querySelectorAll('[data-switch-mixer]').forEach((btn) => {
      btn.addEventListener('click', () => show(true));
    });

    if (root.classList.contains('landing-active')) {
      shell.removeAttribute('aria-hidden');
      setInert(true);
      brandSel.focus();
    }
  });
})();
