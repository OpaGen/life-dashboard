import {$, api, message, node, number, setText} from './ui.mjs';

function option(label, value) {
  const element = node('option', '', label);
  element.value = value;
  return element;
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result).split(',')[1]));
    reader.addEventListener('error', () => reject(new Error('Не удалось прочитать файл.')));
    reader.readAsDataURL(file);
  });
}

export function mountIncomeSettings({notify, report, onChange}) {
  const upload = $('#income-upload');
  const drop = $('#income-drop');
  const previewPanel = $('#income-preview');
  const sheetSelect = $('#income-sheet');
  const dateSelect = $('#income-date');
  const amountSelect = $('#income-amount');
  const currencySelect = $('#income-currency');
  const defaultCurrency = $('#default-currency');
  const numberFormat = $('#income-number-format');
  const deleteButton = $('#delete-income');
  const confirmation = $('#income-confirm');
  const confirm = $('#confirm-delete-income');
  const cancelDelete = $('#cancel-delete-income');
  const importButton = $('#import-income');
  let file = null;
  let preview = null;
  let requestId = 0;
  let modifying = false;

  function reset(clearUpload = true) {
    requestId += 1;
    file = null;
    preview = null;
    if (clearUpload) upload.value = '';
    defaultCurrency.value = '';
    numberFormat.value = 'auto';
    previewPanel.hidden = true;
    confirmation.hidden = true;
    drop.classList.remove('drag-over');
    report('');
  }

  function renderCurrent(income) {
    const {fileName, rowCount} = income ?? {};
    const label = fileName ? `Текущий файл: ${fileName} · строк учтено: ${number.format(rowCount)}` : 'Сводка доходов пока не загружена.';
    setText($('#current-income'), label);
    deleteButton.hidden = !fileName || !confirmation.hidden;
    importButton.textContent = fileName ? 'Заменить сводку доходов' : 'Импортировать';
  }

  function renderPreview(data) {
    const {sheets, sheet, columns, rows, totalRows} = data;
    sheetSelect.replaceChildren(...sheets.map(name => option(name, name)));
    sheetSelect.value = sheet;
    $('#income-sheet-field').hidden = sheets.length < 2;
    const fileName = file.name;
    message($('#income-rows'), `${fileName} · строк в файле: ${number.format(totalRows)}`);

    const table = node('table');
    const head = node('thead');
    const heading = node('tr');
    for (const column of columns) {
      const cell = node('th', '', column);
      cell.scope = 'col';
      heading.append(cell);
    }
    head.append(heading);
    const body = node('tbody');
    for (const row of rows) {
      const line = node('tr');
      line.append(...columns.map((_, index) => node('td', '', row[index] ?? '')));
      body.append(line);
    }
    table.append(head, body);
    $('#preview-table').replaceChildren(table);

    for (const [select, hint, match] of [
      [dateSelect, 'Выберите столбец', /^(?:дата|date|месяц|month)(?:[\s_./-]|$)/iu],
      [amountSelect, 'Выберите столбец', /^(?:сумма|доход|amount|income|total)(?:[\s_./-]|$)/iu],
      [currencySelect, 'Без столбца валюты', /^(?:валюта|currency)(?:[\s_./-]|$)/iu],
    ]) {
      select.replaceChildren(option(hint, ''), ...columns.map((name, index) => option(name, index)));
      const likely = columns.findIndex(name => match.test(name));
      select.value = likely >= 0 ? String(likely) : '';
    }
    importButton.disabled = false;
    previewPanel.hidden = false;
  }

  async function loadPreview(request, sheet) {
    importButton.disabled = true;
    const data = await api('/api/income/preview', {method: 'POST', body: {...file, sheet}});
    if (request !== requestId) return;
    preview = data;
    renderPreview(data);
    notify('Файл прочитан. Проверьте столбцы перед импортом.');
  }

  async function pickFile(selected, clearUpload = true) {
    if (!selected || modifying) return;
    reset(clearUpload);
    const request = requestId;
    if (!/\.(csv|xlsx)$/iu.test(selected.name)) {
      report('Выберите файл CSV или XLSX.');
      return;
    }
    if (selected.size > 10 * 1024 * 1024) {
      report('Размер файла должен быть не больше 10 МБ.');
      return;
    }
    notify('Чтение файла…');
    try {
      const base64 = await readBase64(selected);
      if (request !== requestId) return;
      file = {name: selected.name, base64};
      await loadPreview(request);
    } catch (error) {
      if (request === requestId) report(error.message);
    }
  }

  function setModifying(value) {
    modifying = value;
    for (const control of [upload, sheetSelect, dateSelect, amountSelect, currencySelect, defaultCurrency, numberFormat, deleteButton, confirm, cancelDelete, importButton]) {
      control.disabled = value;
    }
  }

  upload.addEventListener('change', () => void pickFile(upload.files[0], false));
  drop.addEventListener('dragover', event => {
    event.preventDefault();
    if (!modifying) drop.classList.add('drag-over');
  });
  drop.addEventListener('dragleave', event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('drag-over');
  });
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('drag-over');
    void pickFile(event.dataTransfer.files[0]);
  });
  sheetSelect.addEventListener('change', async () => {
    if (!file || modifying) return;
    const request = ++requestId;
    notify('Чтение листа…');
    try {
      await loadPreview(request, sheetSelect.value);
    } catch (error) {
      if (request !== requestId) return;
      sheetSelect.value = preview.sheet;
      importButton.disabled = false;
      report(error.message);
    }
  });
  importButton.addEventListener('click', async () => {
    if (!preview || modifying) return;
    if (!dateSelect.value || !amountSelect.value) {
      report('Выберите столбцы даты и суммы.');
      (dateSelect.value ? amountSelect : dateSelect).focus();
      return;
    }
    const mapping = {date: Number(dateSelect.value), amount: Number(amountSelect.value)};
    if (currencySelect.value) mapping.currency = Number(currencySelect.value);
    const currency = defaultCurrency.value.trim().toUpperCase();
    if ((currency && !/^[A-Z]{3}$/u.test(currency)) || (!currency && mapping.currency === undefined)) {
      report('Укажите трёхбуквенный код валюты, например RUB.');
      defaultCurrency.focus();
      return;
    }
    notify('Импорт доходов…');
    setModifying(true);
    try {
      const result = await api('/api/income/import', {
        method: 'POST',
        body: {...file, sheet: preview.sheet, mapping, defaultCurrency: currency || undefined, numberFormat: numberFormat.value},
      });
      reset();
      renderCurrent(result);
      onChange();
      notify(`Сводка обновлена. Строк учтено: ${number.format(result.rowCount)}.`);
    } catch (error) {
      report(error.message);
    } finally {
      setModifying(false);
    }
  });
  defaultCurrency.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    importButton.click();
  });
  deleteButton.addEventListener('click', () => {
    confirmation.hidden = false;
    deleteButton.hidden = true;
    cancelDelete.focus();
  });
  cancelDelete.addEventListener('click', () => {
    confirmation.hidden = true;
    deleteButton.hidden = false;
    deleteButton.focus();
  });
  confirm.addEventListener('click', async () => {
    notify('Удаление сводки…');
    setModifying(true);
    try {
      await api('/api/income', {method: 'DELETE'});
      confirmation.hidden = true;
      renderCurrent(null);
      onChange();
      notify('Сводка доходов удалена.');
    } catch (error) {
      report(error.message);
    } finally {
      setModifying(false);
    }
  });

  return {reset, renderCurrent, get busy() { return modifying; }};
}
