import path from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import * as XLSX from 'xlsx';

const maxFileBytes = 10 * 1024 * 1024;
const csvSheet = 'CSV';
const currencies = new Set(Intl.supportedValuesOf('currency'));
const currencyAliases = new Map([
  ['₽', 'RUB'],
  ['РУБ', 'RUB'],
  ['РУБ.', 'RUB'],
  ['€', 'EUR'],
  ['£', 'GBP'],
]);
const moneyInteger = /^(?:\d+|[1-9]\d{0,2}(?: \d{3})+|[1-9]\d{0,2}(?:[.]\d{3})+|[1-9]\d{0,2}(?:,\d{3})+)$/;
const decimalSeparators = { dot: '.', comma: ',' };
const ambiguousAmount = Symbol('ambiguous amount');

function readInput(input) {
  const { name, base64 } = input ?? {};
  const fileName = typeof name === 'string' ? path.win32.basename(name.trim()) : '';
  const extension = path.extname(fileName).toLowerCase();
  if (extension !== '.csv' && extension !== '.xlsx') {
    throw new Error('Выберите файл CSV или XLSX.');
  }

  if (typeof base64 !== 'string' || base64.length === 0) {
    throw new Error('Выберите файл с данными.');
  }
  if (base64.length > Math.ceil(maxFileBytes / 3) * 4) {
    throw new Error('Размер файла превышает 10 МБ.');
  }
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error('Не удалось декодировать файл.');
  }

  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > maxFileBytes) throw new Error('Размер файла превышает 10 МБ.');
  return { fileName, extension, bytes };
}

function selectSheet(sheets, requestedSheet) {
  const sheet = requestedSheet ?? sheets[0];
  if (!sheets.includes(sheet)) throw new Error('Выбранный лист не найден.');
  return sheet;
}

function csvDelimiter(text, options) {
  let selected = ',';
  let largestWidth = 0;
  for (const delimiter of [',', ';', '\t']) {
    try {
      const [header] = parseCsv(text, { ...options, delimiter, to: 1 });
      if (header && header.record.length > largestWidth) {
        selected = delimiter;
        largestWidth = header.record.length;
      }
    } catch {
      // Quotes can be valid only with the file's actual delimiter.
    }
  }
  return selected;
}

function readCsv(bytes, requestedSheet) {
  const sheets = [csvSheet];
  const sheet = selectSheet(sheets, requestedSheet);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Сохраните CSV в кодировке UTF-8.');
  }

  const declaredDelimiter = /^sep=([,;\t])(?:\r\n|\n|\r)/i.exec(text);
  if (declaredDelimiter) text = text.slice(declaredDelimiter[0].length);
  const options = { info: true, trim: true, skip_empty_lines: true, relax_column_count_less: true };
  const delimiter = declaredDelimiter?.[1] ?? csvDelimiter(text, options);
  let records;
  try {
    records = parseCsv(text, { ...options, delimiter });
  } catch (error) {
    const row = Number.isInteger(error.lines)
      ? ` в строке ${error.lines + Number(Boolean(declaredDelimiter))}`
      : '';
    throw new Error(`Не удалось прочитать CSV${row}. Проверьте разделители и кавычки.`);
  }

  return {
    sheets,
    sheet,
    date1904: false,
    entries: records.map(({ record, info }) => ({
      row: info.lines + Number(Boolean(declaredDelimiter)),
      values: record,
    })),
  };
}

function readWorkbook(bytes, requestedSheet) {
  let workbook;
  try {
    if (bytes.length < 4 || bytes.readUInt32LE() !== 0x04034b50) throw new Error();
    workbook = XLSX.read(bytes, { dense: true, cellNF: true, cellHTML: false, cellText: false });
    if (!workbook.Directory?.workbooks.some(name => name.endsWith('.xml'))) throw new Error();
  } catch {
    throw new Error('Не удалось открыть книгу XLSX.');
  }

  const sheets = workbook.SheetNames;
  const sheet = selectSheet(sheets, requestedSheet);
  const date1904 = workbook.Workbook?.WBProps?.date1904 === true;
  const cells = workbook.Sheets[sheet]?.['!data'] ?? [];
  const entries = [];
  cells.forEach((record, index) => {
    entries.push({
      row: index + 1,
      values: record.map(cell => cell.t === 'e' ? '#ОШИБКА!' : cell.v),
      dateStyles: record.map(cell => cell.t === 'n' && XLSX.SSF.is_date(cell.z ?? '')),
    });
  });
  return { sheets, sheet, date1904, entries };
}

function isBlank(value) {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

function readTable(input) {
  const { fileName, extension, bytes } = readInput(input);
  const table = extension === '.csv'
    ? readCsv(bytes, input.sheet)
    : readWorkbook(bytes, input.sheet);
  const entries = table.entries.filter(({ values }) => values.some(value => !isBlank(value)));
  if (entries.length === 0) throw new Error('В файле нет строки с заголовками.');

  const [header, ...rows] = entries;
  const width = rows.reduce((largest, row) => Math.max(largest, row.values.length), header.values.length);
  const columns = Array.from({ length: width }, (_, index) => {
    const value = header.values[index];
    return isBlank(value) ? `Столбец ${index + 1}` : String(value).trim();
  });
  return { fileName, columns, rows, sheets: table.sheets, sheet: table.sheet, date1904: table.date1904 };
}

function calendarDate(value, date1904) {
  let year, month, day;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return;
    const date = XLSX.SSF.parse_date_code(value, { date1904 });
    if (!date) return;
    ({ y: year, m: month, d: day } = date);
  } else if (typeof value === 'string') {
    const text = value.trim();
    const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(text);
    const domestic = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/.exec(text);
    const monthOnly = /^(\d{1,2})\.(\d{4})$/.exec(text);
    if (iso) {
      year = Number(iso[1]);
      month = Number(iso[2]);
      day = Number(iso[3] ?? 1);
    } else if (domestic) {
      [, day, , month, year] = domestic.map(Number);
    } else if (monthOnly) {
      [, month, year] = monthOnly.map(Number);
      day = 1;
    } else return;
  } else {
    return;
  }

  if (year < 1 || month < 1 || month > 12 || day < 1) return;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalCurrency(value) {
  if (typeof value !== 'string') return;
  const code = value.trim().toUpperCase();
  const currency = currencyAliases.get(code) ?? code;
  if (currencies.has(currency)) return currency;
}

function amountInMinorUnits(value, digits, numberFormat) {
  if (typeof value !== 'number' && typeof value !== 'string') return;
  const text = String(value).trim().replace(/[\u00a0\u202f]/g, ' ').replace(/^−/, '-');
  const parts = /^([+-]?)(.+)$/.exec(text);
  if (!parts) return;
  const [, sign, unsigned] = parts;
  const integerPattern = typeof value === 'number' ? /^\d+$/ : moneyInteger;
  const separator = typeof value === 'number' ? '.' : decimalSeparators[numberFormat];
  let integer = unsigned;
  let fraction = '';
  if (separator) {
    const pieces = unsigned.split(separator);
    if (pieces.length > 2 || (pieces.length === 2 && !/^\d+$/.test(pieces[1]))) return;
    [integer, fraction = ''] = pieces;
  } else {
    const decimal = /^(.+)([.,])(\d+)$/.exec(unsigned);
    if (decimal && !decimal[1].includes(decimal[2])) {
      if (integerPattern.test(unsigned)) return ambiguousAmount;
      [, integer, , fraction] = decimal;
    }
  }
  if (!integerPattern.test(integer) || fraction.replace(/0+$/, '').length > digits) return;
  const whole = integer.replace(/[ .,]/g, '');
  const minor = Number(whole + fraction.slice(0, digits).padEnd(digits, '0'));
  if (Number.isSafeInteger(minor)) return sign === '-' ? -minor : minor;
}

function selectColumns(mapping, width) {
  const { date, amount, currency } = mapping ?? {};
  const indices = currency == null ? [date, amount] : [date, amount, currency];
  if (indices.some(index => !Number.isInteger(index) || index < 0 || index >= width)) {
    throw new Error('Выберите столбцы даты и суммы и укажите столбец валюты, если он есть.');
  }
  if (new Set(indices).size !== indices.length) {
    throw new Error('Выберите разные столбцы для даты, суммы и валюты.');
  }
  return { date, amount, currency };
}

export function previewIncome(input) {
  const table = readTable(input);
  const { sheets, sheet, columns, rows, date1904 } = table;
  return {
    sheets,
    sheet,
    columns,
    rows: rows.slice(0, 6).map(({ values, dateStyles }) => Array.from({ length: columns.length }, (_, index) => {
      const value = values[index];
      if (dateStyles?.[index]) return calendarDate(value, date1904) ?? value;
      return value ?? null;
    })),
    totalRows: rows.length,
  };
}

export function importIncome(input) {
  const { fileName, columns, rows, date1904 } = readTable(input);
  if (rows.length === 0) throw new Error('В файле нет строк с доходами.');
  const mapping = selectColumns(input.mapping, columns.length);
  const defaultCurrency = normalCurrency(input.defaultCurrency ?? 'RUB');
  if (!defaultCurrency) throw new Error('Укажите код валюты по умолчанию, например RUB.');
  const numberFormat = input.numberFormat ?? 'auto';
  if (!['auto', 'dot', 'comma'].includes(numberFormat)) throw new Error('Выберите десятичный разделитель.');

  const precision = new Map();
  const totals = new Map();
  for (const { row, values } of rows) {
    const date = calendarDate(values[mapping.date], date1904);
    if (!date) throw new Error(`Проверьте дату в строке ${row}.`);
    const rowCurrency = values[mapping.currency];
    const currency = isBlank(rowCurrency) ? defaultCurrency : normalCurrency(rowCurrency);
    if (!currency) throw new Error(`Проверьте валюту в строке ${row}.`);
    if (!precision.has(currency)) {
      const format = new Intl.NumberFormat('en', { style: 'currency', currency });
      precision.set(currency, format.resolvedOptions().maximumFractionDigits);
    }
    const digits = precision.get(currency);
    const amount = amountInMinorUnits(values[mapping.amount], digits, numberFormat);
    if (amount === ambiguousAmount) {
      throw new Error(`Неоднозначная сумма в строке ${row}. Выберите десятичный разделитель.`);
    }
    if (amount === undefined) throw new Error(`Проверьте сумму в строке ${row}.`);

    const month = date.slice(0, 7);
    const key = `${month} ${currency}`;
    const minor = (totals.get(key)?.minor ?? 0) + amount;
    if (!Number.isSafeInteger(minor)) throw new Error(`Итоговая сумма слишком велика в строке ${row}.`);
    totals.set(key, { month, currency, minor, digits });
  }

  const months = [...totals.keys()].sort().map(key => {
    const { month, currency, minor, digits } = totals.get(key);
    return { month, currency, total: minor / (10 ** digits) };
  });
  return { fileName, rowCount: rows.length, months };
}
