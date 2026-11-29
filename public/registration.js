/*
 * 公开报名模块（成员三）。
 * 由 activity.js 在宣传页调用 CampusRegistration.mount({ element, activity, refresh })。
 * 报名不要求登录：提交后服务端返回一次性凭证，页面只把它写进本机 localStorage 方便回填，
 * 报名资格始终以服务端返回为准。
 */
(function () {
  'use strict';

  const STORAGE_PREFIX = 'campus:registration:';
  const FIELDS = [
    { name: 'participant_name', label: '姓名', placeholder: '与学籍一致的真实姓名', maxlength: 50, autocomplete: 'name', mode: 'text' },
    { name: 'phone', label: '手机号', placeholder: '11 位手机号，用于接收活动通知', maxlength: 11, autocomplete: 'tel', mode: 'numeric' },
    { name: 'student_no', label: '学号', hint: '选填', placeholder: '同一活动内学号不可重复', maxlength: 30, autocomplete: 'off', mode: 'text' },
    { name: 'college', label: '学院', placeholder: '例如 计算机学院', maxlength: 100, autocomplete: 'organization', mode: 'text' },
  ];

  let root = null;
  let activity = null;
  let refresh = null;
  let status = { open: false, reason: '', remaining: null };
  let card = null;
  let current = null;
  let busy = false;
  const dom = {};

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function storageKey() {
    return STORAGE_PREFIX + (activity?.id ?? '');
  }

  function recall() {
    try { return localStorage.getItem(storageKey()) || ''; } catch { return ''; }
  }

  function remember(value) {
    try { localStorage.setItem(storageKey(), value); } catch { /* 隐私模式忽略 */ }
  }

  function forget() {
    try { localStorage.removeItem(storageKey()); } catch { /* 隐私模式忽略 */ }
  }

  async function post(path, payload) {
    const response = await fetch(path, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    let body = null;
    try { body = await response.json(); } catch { /* 非 JSON 响应 */ }
    if (!response.ok) {
      const error = new Error(body?.message || '网络异常，请稍后重试');
      error.code = body?.code || 'NETWORK_ERROR';
      error.status = response.status;
      throw error;
    }
    return body?.data ?? null;
  }

  function api(path) {
    return `/api/public/activities/${encodeURIComponent(activity.id)}${path}`;
  }

  function countOf(value) {
    return [...String(value ?? '').trim()].length;
  }

  function checkField(name, value) {
    const text = String(value ?? '');
    if (name === 'student_no') {
      if (!text.trim()) return null;
      return /^[A-Za-z0-9]{4,30}$/.test(text.replace(/\s/g, '')) ? null : '学号应为 4 到 30 位字母或数字';
    }
    if (name === 'phone') {
      return /^1[3-9]\d{9}$/.test(text.replace(/[\s-]/g, '')) ? null : '请输入 11 位中国大陆手机号';
    }
    if (name === 'participant_name') {
      if (countOf(text) < 2) return '请填写至少 2 个字的姓名';
      return countOf(text) > 50 ? '姓名不能超过 50 个字' : null;
    }
    if (countOf(text) < 2) return '请填写学院';
    return countOf(text) > 100 ? '学院不能超过 100 个字' : null;
  }

  function setFieldError(name, message) {
    const wrap = dom.fields[name];
    if (!wrap) return;
    wrap.error.textContent = message || '';
    wrap.error.hidden = !message;
    if (message) wrap.input.setAttribute('aria-invalid', 'true');
    else wrap.input.removeAttribute('aria-invalid');
  }

  function clearErrors() {
    for (const name of Object.keys(dom.fields)) setFieldError(name, '');
    dom.formError.hidden = true;
    dom.formError.replaceChildren();
  }

  function showFormError(message, guide) {
    dom.formError.replaceChildren(element('span', '', message));
    if (guide) {
      const link = element('button', 'reg-inline-link', '去查询我的报名');
      link.type = 'button';
      link.addEventListener('click', () => {
        dom.queryInput.value = recall();
        dom.queryInput.focus();
        dom.queryBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      dom.formError.append(link);
    }
    dom.formError.hidden = false;
  }

  function setStatus(next) {
    status = {
      open: Boolean(next.open),
      reason: next.reason || '报名已关闭',
      remaining: Number.isFinite(Number(next.remaining)) ? Number(next.remaining) : null,
    };
    render();
  }

  function render() {
    if (!root) return;
    dom.form.hidden = !status.open || Boolean(card);
    dom.locked.hidden = status.open;
    if (!status.open) dom.locked.textContent = `${status.reason}。需要查询或取消原有报名，请在下方输入报名凭证。`;
    dom.remaining.textContent = status.remaining === null ? '' : `剩余 ${status.remaining} 个名额`;
    dom.remaining.hidden = !status.open || status.remaining === null;
    dom.success.hidden = card !== 'success';
    dom.result.hidden = card !== 'result';
    dom.switchBack.hidden = !(status.open && card);
  }

  function fillResult(registration, canCancel) {
    current = registration;
    const active = registration.status === 'active';
    dom.resultChip.textContent = active ? '报名有效' : '已取消';
    dom.resultChip.className = `reg-chip ${active ? 'reg-chip-active' : 'reg-chip-muted'}`;
    dom.resultName.textContent = registration.participant_name;
    dom.resultDetails.replaceChildren();
    for (const [label, value] of [
      ['手机号', registration.phone],
      ['学号', registration.student_no || '未填写'],
      ['学院', registration.college],
      ['报名时间', registration.registered_at?.slice(0, 16).replace('T', ' ') ?? '—'],
      ['报名编号', `#${registration.id}`],
    ]) {
      dom.resultDetails.append(element('dt', '', label), element('dd', '', value));
    }
    if (!active && registration.cancelled_at) {
      dom.resultDetails.append(element('dt', '', '取消时间'), element('dd', '', registration.cancelled_at.slice(0, 16).replace('T', ' ')));
    }
    dom.cancel.hidden = !canCancel;
  }

  function showSuccess(data) {
    card = 'success';
    dom.successId.textContent = `报名编号 #${data.registration.id}`;
    dom.credential.textContent = data.credential;
    dom.successNote.textContent = data.remaining > 0
      ? `名额已为你保留，本活动还剩 ${data.remaining} 个名额。`
      : '名额已为你保留，本活动名额已满。';
    render();
  }

  function resetToForm() {
    card = null;
    current = null;
    render();
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (busy) return;
    clearErrors();
    const values = {};
    let invalid = null;
    for (const field of FIELDS) {
      const input = dom.fields[field.name].input;
      values[field.name] = input.value.trim();
      const message = checkField(field.name, input.value);
      if (message) {
        setFieldError(field.name, message);
        invalid = invalid || input;
      }
    }
    if (invalid) {
      invalid.focus();
      return;
    }
    busy = true;
    dom.submit.disabled = true;
    dom.submit.textContent = '正在提交…';
    try {
      const data = await post(api('/registrations'), values);
      remember(data.credential);
      dom.queryInput.value = data.credential;
      showSuccess(data);
      dom.form.reset();
      refresh?.();
    } catch (error) {
      if (error.code === 'DUPLICATE_REGISTRATION') {
        showFormError(error.message, true);
      } else if (['REGISTRATION_FULL', 'REGISTRATION_CLOSED'].includes(error.code)) {
        showFormError(error.message, false);
        refresh?.();
      } else if (error.code === 'INVALID_PHONE') {
        setFieldError('phone', error.message);
        dom.fields.phone.input.focus();
      } else if (error.code === 'INVALID_STUDENT_NO') {
        setFieldError('student_no', error.message);
        dom.fields.student_no.input.focus();
      } else {
        showFormError(error.message, false);
      }
    } finally {
      busy = false;
      dom.submit.disabled = false;
      dom.submit.textContent = '提交报名';
    }
  }

  async function onQuery(event) {
    event.preventDefault();
    const credential = dom.queryInput.value.trim();
    dom.queryError.hidden = true;
    dom.queryError.textContent = '';
    if (!credential) {
      dom.queryError.textContent = '请输入报名凭证';
      dom.queryError.hidden = false;
      dom.queryInput.focus();
      return;
    }
    dom.querySubmit.disabled = true;
    try {
      const data = await post(api('/registrations/query'), { credential });
      remember(credential);
      fillResult(data.registration, data.can_cancel);
      card = 'result';
      render();
    } catch (error) {
      dom.queryError.textContent = error.message;
      dom.queryError.hidden = false;
    } finally {
      dom.querySubmit.disabled = false;
    }
  }

  async function onCancel() {
    if (!current || busy) return;
    if (!window.confirm('确认取消这次报名？取消后名额会立即释放，原凭证将不能用于签到。')) return;
    busy = true;
    dom.cancel.disabled = true;
    dom.queryError.hidden = true;
    try {
      const result = await post(api('/registrations/cancel'), { credential: dom.queryInput.value.trim() || recall() });
      fillResult({ ...current, status: 'cancelled', cancelled_at: result.cancelled_at }, false);
      refresh?.();
    } catch (error) {
      dom.queryError.textContent = error.message;
      dom.queryError.hidden = false;
    } finally {
      busy = false;
      dom.cancel.disabled = false;
    }
  }

  function build() {
    root.replaceChildren();
    root.classList.add('registration-module');

    dom.locked = element('p', 'reg-locked', '');
    dom.locked.hidden = true;

    const form = document.createElement('form');
    form.className = 'reg-form';
    form.noValidate = true;
    form.addEventListener('submit', onSubmit);
    dom.form = form;
    dom.fields = {};
    for (const field of FIELDS) {
      const wrap = element('div', 'reg-field');
      const label = element('label', '', field.label);
      label.htmlFor = `reg-${field.name}`;
      if (field.hint) label.append(element('small', '', ` · ${field.hint}`));
      const input = document.createElement('input');
      input.id = `reg-${field.name}`;
      input.name = field.name;
      input.type = 'text';
      input.maxLength = field.maxlength;
      input.placeholder = field.placeholder;
      input.autocomplete = field.autocomplete;
      input.inputMode = field.mode;
      const error = element('p', 'reg-field-error', '');
      error.hidden = true;
      // 只有已经报错的字段才实时重算，避免用户刚输入一个字就被判定为错误。
      input.addEventListener('input', () => {
        if (error.hidden) return;
        if (!checkField(field.name, input.value)) setFieldError(field.name, '');
      });
      wrap.append(label, input, error);
      dom.fields[field.name] = { wrap, input, error };
      form.append(wrap);
    }
    dom.remaining = element('p', 'reg-remaining', '');
    dom.remaining.hidden = true;
    dom.formError = element('p', 'reg-form-error', '');
    dom.formError.setAttribute('role', 'alert');
    dom.formError.hidden = true;
    dom.submit = element('button', 'primary reg-submit', '提交报名');
    dom.submit.type = 'submit';
    form.append(dom.remaining, dom.formError, dom.submit);

    const success = element('div', 'reg-card reg-card-success');
    success.hidden = true;
    dom.successId = element('p', 'reg-card-meta', '');
    dom.credential = element('code', 'reg-credential', '');
    dom.successNote = element('p', 'reg-card-copy', '');
    dom.credentialHint = element('p', 'hint', '报名凭证只显示这一次。请截图或复制保存，查询和取消报名都需要它。');
    const copyRow = element('div', 'reg-credential-row');
    const copy = element('button', 'secondary reg-copy', '复制凭证');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      const value = dom.credential.textContent;
      try {
        await navigator.clipboard.writeText(value);
        copy.textContent = '已复制';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(dom.credential);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        copy.textContent = '已选中，请复制';
      }
      setTimeout(() => { copy.textContent = '复制凭证'; }, 2500);
    });
    copyRow.append(dom.credential, copy);
    success.append(
      element('p', 'reg-card-eyebrow', '报名成功'),
      element('h3', '', '名额已为你保留'),
      dom.successId,
      copyRow,
      dom.successNote,
      dom.credentialHint,
    );
    dom.success = success;

    const result = element('div', 'reg-card');
    result.hidden = true;
    dom.resultChip = element('span', 'reg-chip', '');
    dom.resultName = element('h3', '', '');
    dom.resultDetails = element('dl', 'reg-result-details');
    dom.cancel = element('button', 'secondary reg-cancel', '取消这次报名');
    dom.cancel.type = 'button';
    dom.cancel.addEventListener('click', onCancel);
    result.append(dom.resultChip, dom.resultName, dom.resultDetails, dom.cancel);
    dom.result = result;

    dom.switchBack = element('button', 'text-button reg-switch', '返回报名表');
    dom.switchBack.type = 'button';
    dom.switchBack.addEventListener('click', resetToForm);
    dom.switchBack.hidden = true;

    const query = element('section', 'reg-query');
    query.append(element('h3', '', '已报名？查询或取消'));
    const queryForm = document.createElement('form');
    queryForm.className = 'reg-query-form';
    queryForm.noValidate = true;
    queryForm.addEventListener('submit', onQuery);
    dom.queryInput = document.createElement('input');
    dom.queryInput.type = 'text';
    dom.queryInput.placeholder = '输入 16 位报名凭证';
    dom.queryInput.maxLength = 24;
    dom.queryInput.autocomplete = 'off';
    dom.queryInput.setAttribute('aria-label', '报名凭证');
    dom.querySubmit = element('button', 'secondary', '查询');
    dom.querySubmit.type = 'submit';
    queryForm.append(dom.queryInput, dom.querySubmit);
    dom.queryError = element('p', 'reg-form-error', '');
    dom.queryError.setAttribute('role', 'alert');
    dom.queryError.hidden = true;
    query.append(
      queryForm,
      element('p', 'hint', '凭证在报名成功时显示一次；忘记凭证可凭报名手机号联系主办方。'),
      dom.queryError,
    );
    dom.queryBox = query;

    root.append(dom.locked, form, success, result, dom.switchBack, query);
  }

  function mount(options) {
    activity = options?.activity || null;
    refresh = options?.refresh;
    root = options?.element;
    if (!root || !activity) return;
    build();
    // 首屏先用活动详情里的 registration 字段渲染，随后的状态事件会覆盖它。
    setStatus(activity.registration || {});
    dom.queryInput.value = recall();
  }

  window.addEventListener('campus:registration-status', (event) => {
    const detail = event.detail || {};
    if (root && detail.activity_id && String(detail.activity_id) !== String(activity?.id)) return;
    setStatus(detail);
  });

  window.CampusRegistration = { mount };
})();
