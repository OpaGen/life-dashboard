export const $ = (selector, from = document) => from.querySelector(selector);

export const number = new Intl.NumberFormat('ru-RU');
export const date = new Intl.DateTimeFormat('ru-RU', {dateStyle: 'long'});

export function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value != null) element.textContent = value;
  return element;
}

export function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

export function message(element, text = '') {
  if (text) element.hidden = false;
  setText(element, text);
  if (!text) element.hidden = true;
}

export async function api(path, {method = 'GET', body, token} = {}) {
  const headers = {Accept: 'application/json'};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(method==='GET' ? 55000 : 180000),
    });
  } catch {
    throw new Error('Связь с сервером потеряна.');
  }
  if (response.status === 204) return null;
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(result?.error || 'Сервер не смог выполнить запрос.');
    error.status = response.status;
    throw error;
  }
  return result;
}
