import { signalArchiveChange } from '/site.js';

export const byId = id => document.getElementById(id);
export const apiRoot = '/admin/api/';

export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (typeof value === 'boolean') { if (value) node.setAttribute(key, ''); }
    else if (value !== null && value !== undefined) node.setAttribute(key, value);
  }
  node.append(...children.flat().filter(child => child != null));
  return node;
}

export function button(label, action, style = '') {
  return el('button', {type: 'button', class: style, onclick: action}, label);
}

export function notify(text, error = false) {
  const status = byId('status');
  status.hidden = !text;
  status.textContent = text;
  status.dataset.error = error;
  if (error) status.scrollIntoView({block: 'nearest'});
}

export async function run(task, control) {
  const wasDisabled = control?.disabled;
  if (control) control.disabled = true;
  try { return await task(); }
  catch (error) { notify(error.message || '操作未完成，请重试。', true); }
  finally { if (control) control.disabled = wasDisabled; }
}

export async function api(path, payload) {
  const response = await fetch(apiRoot + path, payload === undefined ? {} : {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-BJW-Admin': '1'},
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '操作未完成，请重试。');
  if (payload !== undefined) signalArchiveChange();
  return result;
}

export function upload(path, file, progress, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', apiRoot + path);
    request.setRequestHeader('X-BJW-Admin', '1');
    for (const [key, value] of Object.entries(headers)) request.setRequestHeader(key, value);
    request.upload.onprogress = event => progress(event.lengthComputable ? event.loaded / event.total : 0);
    request.onload = () => {
      try {
        const result = JSON.parse(request.responseText);
        if (request.status >= 200 && request.status < 300) {
          if (path === 'restore' || result.outcome === 'success') signalArchiveChange();
          resolve(result);
        }
        else reject(new Error(result.error || '上传未完成。'));
      } catch { reject(new Error('无法读取服务器返回的上传结果。')); }
    };
    request.onerror = () => reject(new Error('上传连接中断，请重试。'));
    request.send(file);
  });
}

export function field(form, label, name, value = '', options = {}) {
  const {type = 'text', choices, wide = false, ...rest} = options;
  let input;
  if (choices) {
    input = el('select', {name, ...rest}, choices.map(([id, title]) => el('option', {value: id}, title)));
    input.value = value ?? '';
  } else if (type === 'textarea') {
    input = el('textarea', {name, ...rest});
    input.value = value ?? '';
  } else {
    input = el('input', {name, type, ...rest, ...(type === 'checkbox' ? {checked: Boolean(value)} : {value: value ?? ''})});
  }
  const className = [wide ? 'wide' : '', type === 'checkbox' ? 'check' : ''].join(' ');
  form.append(el('label', {class: className}, ...(type === 'checkbox' ? [input, label] : [label, input])));
  return input;
}

export function formValues(form) {
  const data = Object.fromEntries(new FormData(form));
  for (const field of form.querySelectorAll('input[type=checkbox]')) data[field.name] = field.checked;
  return data;
}

export function editor(title, body) {
  const dialog = byId('editor');
  byId('editor-title').textContent = title;
  byId('editor-body').replaceChildren(body);
  if (!dialog.open) dialog.showModal();
  return () => dialog.close();
}

export function saveButton(form, handler, label = '保存') {
  const control = el('button', {type: 'submit', class: 'primary'}, label);
  form.append(el('div', {class: 'form-actions wide'}, control));
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(handler, control).then(result => {
      if (result === undefined && byId('status').dataset.error === 'true' && byId('editor').open) {
        let error = form.querySelector('.form-error');
        if (!error) { error = el('p', {class: 'form-error wide', role:'alert'}); form.append(error); }
        error.textContent = byId('status').textContent;
      }
    });
  });
}

export function choices(items, placeholder = '未设置') {
  return [['', placeholder], ...items.map(item => [item.id, item.title || item.name])];
}

export function bytes(value) {
  if (!value) return '0 KB';
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(0)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(2)} GB`;
}
