/* Two reversible setup steps. Credentials and identity remain owned by app.js. */
window.OverseerSetup = (() => {
  const el = id => document.getElementById(id);
  let recovery = false;
  let hooks = {}, modelBefore = '', currentModel = {}, nameWired = false;
  const screen = () => el('screen-connect');
  const providers = {
    grok: ['Grok','Sign in'], kimi: ['Kimi','Sign in'], openrouter: ['OpenRouter','API key'],
    openai: ['OpenAI','ChatGPT or API key'], anthropic: ['Anthropic','API key'], gemini: ['Gemini','API key'],
    ollama: ['Ollama','Free · local'], xai: ['xAI','API key'], groq: ['Groq','API key'],
    mistral: ['Mistral','API key'], deepseek: ['DeepSeek','API key'], together: ['Together','API key'],
    fireworks: ['Fireworks','API key'], perplexity: ['Perplexity','API key'], cerebras: ['Cerebras','API key'],
    antigravity: ['Antigravity','Your Google plan'], custom: ['Custom','Your endpoint'], 'claude-cli': ['Claude Code','Your Claude subscription']
  };
  const agyModelRequired = 'Sign in and choose a model available on your Antigravity plan.';
  function clearAgyValidation() {
    const msg = el('connect-msg');
    if (msg?.textContent !== agyModelRequired) return false;
    msg.textContent = '';
    return true;
  }
  function reflectProvider(provider) {
    const title = el('ov-connection-title');
    if (title) title.textContent = provider === 'starnet' ? 'Your StarNet account' : (providers[provider]?.[0] || 'Provider');
    const help = el('ov-connection-help');
    if (help) help.textContent = provider === 'starnet' ? 'Confirm your account in the browser, then choose a model.'
      : provider === 'ollama' ? 'Choose a model installed on this computer.'
      : provider === 'antigravity' ? 'WAKE starts a conversation on your Google plan. Antigravity gets your Overseer’s name and purpose and can work with your crew. Automated planning needs a separate model.'
      : provider === 'claude-cli' ? 'Sign in with your Claude subscription, then choose a model.'
      : provider === 'custom' ? 'Enter your endpoint, then choose or enter a model ID.'
      : provider === 'openai' ? 'Sign in with ChatGPT or add an OpenAI API key.'
      : ['grok','kimi','codex'].includes(provider) ? 'Sign in, then choose a model from your account.'
      : 'Add your provider’s API key, then choose a model.';
    const custom = el('ov-model-custom');
    if (custom) custom.hidden = provider === 'antigravity';
    const foot = el('ov-model-dialog').querySelector('.ov-model-dialog-foot .ov-help');
    if (foot) foot.textContent = provider === 'antigravity' ? 'Choose a model on your Antigravity plan.' : 'Choose a model above, or enter its exact ID.';
    if (provider !== 'antigravity') el('ov-model-open').disabled = false;
    const logo = el('ov-connection-logo');
    if (logo) {
      logo.classList.toggle('ov-starnet-logo', provider === 'starnet');
      logo.style.setProperty('--provider-icon', 'url("' + new URL('assets/brand/' + (provider === 'starnet' ? 'starnet-wordmark.svg' : 'providers/' + (provider === 'codex' ? 'openai' : provider) + '.svg'), document.baseURI).href + '")');
    }
  }
  function beginConnection() {
    screen().dataset.connection = 'open';
    screen().querySelector('.ov-connection').hidden = false;
    el('ov-brain').scrollTop = 0;
    el('ov-change-provider').focus();
  }
  // A refusal that names a key of the provider's own page opens that page first: from the list, that key was not on the screen.
  function pointAt(id) { beginConnection(); el(id)?.focus(); }
  function showProviders() {
    screen().dataset.connection = 'choose';
    screen().querySelector('.ov-connection').hidden = true;
    el('ov-brain').scrollTop = 0;
    clearAgyValidation(); { const m = el('connect-msg'); if (m) m.textContent = ''; }   // what the last provider still needed says nothing about the list
    screen().querySelector('.prov.sel:not(.hidden)')?.focus();
  }
  function reflectModel(item, provider, models, none) {
    currentModel = { ...item, provider };
    if (el('ov-model-dialog')?.open) return;
    if (provider === 'antigravity') {
      const available = models && models.length > 0;
      el('ov-model-open').disabled = !available;
      if (!available) {
        el('ov-model-name').textContent = 'Model selection unavailable';
        el('ov-model-detail').textContent = 'Check your Antigravity connection above';
        renderReasoning();
        return;
      }
      if (models.some(m => m.id === item.id) && clearAgyValidation()) {
        el('ov-model-open').scrollIntoView?.({ block: 'nearest' });
      }
    }
    // an id with no display name of its own (typed, or a bare catalog row) shows verbatim — humanized it read as StarNet
    // stripping the dashes from the id it would send (#126)
    el('ov-model-name').textContent = !item.id ? 'Choose a model' : (!item.name || item.name === item.id) ? item.id : ModelDock.labels.model(item);
    el('ov-model-detail').textContent = item.id ? 'Change model or browse the catalog' : models && !models.length && none ? none[0].toUpperCase() + none.slice(1) : 'Browse the model catalog';
    renderReasoning();
  }
  function renderReasoning() {
    const api = ModelDock.efforts, item = currentModel;
    const options = api.optionsFor(item), presets = api.presetsFor(item);
    const selected = Harness.getReasoningEffort(item.provider);
    el('ov-reasoning').hidden = item.provider === 'antigravity' || !item.id || !presets.length;
    const active = api.presetFor(selected, item);
    const render = (id, choices) => {
      const wrap = el(id); wrap.replaceChildren();
      choices.forEach(choice => {
        const button = document.createElement('button'); button.type = 'button';
        button.textContent = choice.label; button.setAttribute('aria-pressed', String(choice.active));
        button.onclick = () => { Harness.setReasoningEffort(choice.value,item.provider); renderReasoning(); };
        wrap.appendChild(button);
      });
    };
    render('ov-reasoning-presets', presets.map(p => ({label:p.label, value:api.forPreset(p.id,selected,item), active:active?.id === p.id})));
    render('ov-reasoning-exact', options.map(value => ({label:api.label(value), value, active:selected === value})));
  }
  /* A WEBKIT WITHOUT showModal (Safari before 15.4: macOS 11 and older) threw on the Model button, so the picker never opened (an
     "inert model-choice button" report). bootguard names such an engine in its banner; the picker still opens there. With
     showModal nothing changes. Without it: show() (non-modal) when the engine has it; with no <dialog> support at all, the open
     attribute, and the element gets an `open` that reads it, the property every key handler here and in app.js checks. Either way
     the fallback class lifts it over the setup screen (overseer-setup.css), where showModal's top layer would have put it. */
  function showDialog(dialog) {
    if (typeof dialog.showModal === 'function') { dialog.showModal(); return; }
    dialog.classList.add('ov-dialog-fallback');
    if (typeof dialog.show === 'function') { dialog.show(); return; }
    if (!('open' in dialog)) Object.defineProperty(dialog, 'open', { configurable: true, get() { return this.hasAttribute('open'); } });
    dialog.setAttribute('open', '');
  }
  function closeDialog(dialog) {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    dialog.classList.remove('ov-dialog-fallback');
  }
  function openModel() {
    modelBefore = el('in-model').value;
    showDialog(el('ov-model-dialog'));
    el('in-model').focus(); el('in-model').select();
  }
  function finishModel(cancel) {
    const dialog = el('ov-model-dialog');
    if (!dialog.open) return false;
    if (cancel) el('in-model').value = modelBefore;
    closeDialog(dialog); hooks.closeModel?.(); hooks.refreshModel?.();
    el('ov-model-open').focus();
    return true;
  }
  const cancelModel = () => finishModel(true);
  const modelPicked = () => finishModel(false);
  function select(step, focus = true) {
    if (recovery) step = 'brain';
    const screen = el('screen-connect');
    screen.dataset.setupStep = step;
    const brain = step === 'brain';
    el('ov-identity').hidden = brain;
    el('ov-brain').hidden = !brain;
    el('btn-setup-next').hidden = brain;
    el('btn-wake').hidden = !brain;
    el('btn-back').hidden = !brain;
    screen.querySelectorAll('[data-setup-step]').forEach(button => {
      if (button.dataset.setupStep === step) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    screen.querySelector('.ov-grid').scrollTop = 0;
    if (focus) {
      const target = brain ? (screen.dataset.connection === 'open' ? el('ov-change-provider') : screen.querySelector('.prov.sel:not(.hidden)')) || el('ov-model-open') : el('in-name');
      target.focus();
    }
  }
  function init(isRecovery, callbacks) {
    hooks = callbacks || {};
    recovery = !!isRecovery;
    showProviders();
    el('ov-change-provider').onclick = showProviders;
    el('ov-model-open').onclick = openModel;
    el('ov-model-cancel').onclick = cancelModel;
    el('ov-model-custom').onclick = modelPicked;
    el('ov-model-dialog').oncancel = event => { event.preventDefault(); cancelModel(); };
    const reflectName = () => { el('ov-name-length').textContent = el('in-name').value.length + ' / 18'; };
    if (!nameWired) { el('in-name').addEventListener('input',reflectName); nameWired = true; }
    reflectName();
    el('ov-skin-count').textContent = el('skin-picker').querySelectorAll('button').length + ' characters';
    document.querySelectorAll('.prov-grid .prov').forEach(button => {
      const id = button.dataset.prov, info = providers[id];
      if (!info) return;
      const icon = document.createElement('span'); icon.className = 'ov-provider-logo';
      icon.style.setProperty('--provider-icon', 'url("' + new URL('assets/brand/providers/' + id + '.svg', document.baseURI).href + '")');
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span'); label.className = 'ov-provider-label';
      const name = document.createElement('span'); name.textContent = info[0];
      const hint = document.createElement('small'); hint.textContent = info[1];
      label.append(name, hint); button.replaceChildren(icon, label);
      button.setAttribute('aria-label', info[0] + ' — ' + info[1]);
    });
    el('screen-connect').querySelector('.ov-setup-nav').hidden = recovery;
    el('screen-connect').querySelectorAll('[data-setup-step]').forEach(button => {
      button.onclick = () => select(button.dataset.setupStep);
    });
    el('btn-setup-next').onclick = () => select('brain');
    if (!recovery) {
      el('btn-back').classList.remove('hidden');
      el('btn-back').textContent = '← YOUR OVERSEER';
      el('btn-back').onclick = () => select('identity');
      el('in-name').onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); select('brain'); }
      };
    }
    select(recovery ? 'brain' : 'identity', false);
    if (recovery) beginConnection();
  }
  // showStep: a setup restored after the page reloaded mid wire test (#181, app.js restoreWakeDraft) opens on the brain step
  return { init, agyModelRequired, reflectProvider, reflectModel, beginConnection, pointAt, modelPicked, cancelModel, showStep: select };
})();
