import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { importIncome, previewIncome } from '../src/income.mjs';

function csv(text, options = {}) {
  return {
    name: 'доходы.csv',
    base64: Buffer.from(text).toString('base64'),
    ...options,
  };
}

function workbookFile(sheets, { date1904 = false, ...options } = {}) {
  const workbook = XLSX.utils.book_new();
  workbook.Workbook = { WBProps: { date1904 } };
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return {
    name: 'доходы.xlsx',
    base64: XLSX.write(workbook, { bookType: 'xlsx', type: 'base64' }),
    ...options,
  };
}

test('CSV preview keeps blank headers, quoted fields and only six data rows', async () => {
  const input = csv(
    '\uFEFFДата;;Примечание\r\n2026-01-01;12;"Работа; договор"\r\n'
    + '2026-01-02;20;"Первая строка\nВторая строка"\r\n'
    + '2026-01-03;30;\r\n\r\n2026-01-04;40;\r\n'
    + '2026-01-05;50;\r\n2026-01-06;60;\r\n2026-01-07;70;\r\n',
  );

  const preview = await previewIncome(input);
  assert.deepEqual(preview.sheets, ['CSV']);
  assert.equal(preview.sheet, 'CSV');
  assert.deepEqual(preview.columns, ['Дата', 'Столбец 2', 'Примечание']);
  assert.equal(preview.rows.length, 6);
  assert.deepEqual(preview.rows[0], ['2026-01-01', '12', 'Работа; договор']);
  assert.deepEqual(preview.rows[1], ['2026-01-02', '20', 'Первая строка\nВторая строка']);
  assert.equal(preview.totalRows, 7);
});

test('CSV import totals all rows by month and currency with exact minor units', async () => {
  const input = csv(
    'Дата;Сумма;Валюта\n01.02.2026;1\u202f234,50;₽\n'
    + '2026-02-02;−34,50;руб.\n2026-02-04;1,234.50;USD\n'
    + '2026-01-31;0,10;\n2026-01-31;0,20;\n2026-02-07;-5;USD\n2026-02-09;10,75;usd',
    { mapping: { date: 0, amount: 1, currency: 2 }, defaultCurrency: 'RUB' },
  );

  assert.deepEqual(await importIncome(input), {
    fileName: 'доходы.csv',
    rowCount: 7,
    months: [
      { month: '2026-01', currency: 'RUB', total: 0.3 },
      { month: '2026-02', currency: 'RUB', total: 1200 },
      { month: '2026-02', currency: 'USD', total: 1240.25 },
    ],
  });
});

test('CSV import recognizes comma and tab delimiters and a remapped column order', async () => {
  for (const [delimiter, amount] of [[',', '"14,20"'], ['\t', '14,20']]) {
    const input = csv(
      ['Сумма' + delimiter + 'Дата', amount + delimiter + '2026-04-01'].join('\n'),
      { mapping: { date: 1, amount: 0 }, defaultCurrency: 'EUR' },
    );
    assert.deepEqual((await importIncome(input)).months, [
      { month: '2026-04', currency: 'EUR', total: 14.2 },
    ]);
  }
});

test('imports monthly totals from a month column without a day', async () => {
  const input = csv('Месяц;Сумма\n2026-10;150\n11.2026;200', { mapping: { date: 0, amount: 1 } });
  assert.deepEqual((await importIncome(input)).months, [
    { month: '2026-10', currency: 'RUB', total: 150 },
    { month: '2026-11', currency: 'RUB', total: 200 },
  ]);
});

test('CSV import reads grouped integers and decimal amounts with distinct separators', async () => {
  const input = csv('Дата;Сумма\n2026-01-01;1 230\n2026-01-01;1.234,56\n2026-01-01;0,010', {
    mapping: { date: 0, amount: 1 },
  });

  assert.deepEqual((await importIncome(input)).months, [
    { month: '2026-01', currency: 'RUB', total: 2464.57 },
  ]);
});

test('ambiguous amounts require an explicit decimal separator', async () => {
  const options = { mapping: { date: 0, amount: 1 }, defaultCurrency: 'KWD' };
  const input = csv('Дата;Сумма\n2026-01-01;1,234', options);
  await assert.rejects(async () => importIncome(input), /неоднозначная сумма.*строке 2/iu);
  assert.equal((await importIncome({ ...input, numberFormat: 'comma' })).months[0].total, 1.234);
  assert.equal((await importIncome({ ...input, numberFormat: 'dot' })).months[0].total, 1234);
  const excessivePrecision = csv('Дата;Сумма\n2026-01-01;123.456', {
    ...options, defaultCurrency: 'RUB', numberFormat: 'dot',
  });
  await assert.rejects(async () => importIncome(excessivePrecision), /проверьте сумму.*строке 2/iu);
});

test('XLSX preview lists real workbook sheets and imports a selected sheet', async () => {
  const input = workbookFile({
    Прочее: [['Текст'], ['Данные']],
    Доходы: [['Дата', 'Сумма'], [new Date(2026, 0, 31, 23), 875.12], ['01.02.2026', -5.12]],
  }, { sheet: 'Доходы', mapping: { date: 0, amount: 1 } });

  const preview = await previewIncome(input);
  assert.deepEqual(preview.sheets, ['Прочее', 'Доходы']);
  assert.equal(preview.sheet, 'Доходы');
  assert.deepEqual(preview.columns, ['Дата', 'Сумма']);
  assert.deepEqual(preview.rows[0], ['2026-01-31', 875.12]);
  assert.equal(preview.totalRows, 2);
  assert.deepEqual((await importIncome(input)).months, [
    { month: '2026-01', currency: 'RUB', total: 875.12 },
    { month: '2026-02', currency: 'RUB', total: -5.12 },
  ]);
});

test('XLSX import honors the workbook 1904 date system', async () => {
  const input = workbookFile({ Доходы: [['Дата', 'Сумма'], [31.5, 10]] }, {
    date1904: true,
    mapping: { date: 0, amount: 1 },
  });

  assert.deepEqual((await importIncome(input)).months, [
    { month: '1904-02', currency: 'RUB', total: 10 },
  ]);
});

test('invalid CSV rows reject the whole import with the relevant row and field', async () => {
  const cases = [
    ['31.02.2026;200;RUB', /дат/iu],
    ['2026-01-02;к выдаче;RUB', /сумм/iu],
    ['2026-01-02;1,23,00;RUB', /сумм/iu],
    ['2026-01-02;1,234,56;RUB', /сумм/iu],
    ['2026-01-02;;RUB', /сумм/iu],
    ['2026-01-02;200;ZZZ', /валют/iu],
  ];
  for (const [invalidRow, message] of cases) {
    const input = csv('Дата;Сумма;Валюта\n2026-01-01;100;RUB\n\n' + invalidRow, {
      mapping: { date: 0, amount: 1, currency: 2 },
    });
    await assert.rejects(async () => importIncome(input), error => {
      assert.match(error.message, /строк[ае] 4/iu);
      assert.match(error.message, message);
      return true;
    });
  }
});

test('import rejects unknown sheets, duplicate mappings and files without income rows', async () => {
  await assert.rejects(async () => previewIncome(csv('Дата;Сумма\n2026-01-01;100', {
    sheet: 'Не существует',
  })), /лист/iu);
  await assert.rejects(async () => importIncome(csv('Дата;Сумма\n2026-01-01;100', {
    mapping: { date: 0, amount: 0 },
  })), /столб/iu);
  await assert.rejects(async () => importIncome(csv('Дата;Сумма\n\n', {
    mapping: { date: 0, amount: 1 },
  })), /строк/iu);
});

test('preview rejects a text file mislabeled as XLSX and malformed CSV quoting', async () => {
  await assert.rejects(async () => previewIncome(csv('Дата;Сумма', {
    name: 'доходы.xlsx',
  })), /XLSX/u);
  await assert.rejects(async () => previewIncome(csv('Дата;Сумма\n2026-01-01;"14,20')), /CSV/u);
});
