import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const [input, yearArgument = '2026'] = process.argv.slice(2);
const dataYear = Number(yearArgument);
if (!input || !Number.isInteger(dataYear) || dataYear < 2024 || dataYear > 2100) {
  throw new Error('Usage: node scripts/import-life-table.mjs <WPP abridged medium CSV.gz> [2024–2100]');
}

const sourceUrl = 'https://population.un.org/wpp/downloads';
const sourceFileUrl = 'https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20(Standard)/CSV_FILES/WPP2024_Life_Table_Abridged_Medium_2024-2100.csv.gz';
const citation = 'United Nations, Department of Economic and Social Affairs, Population Division (2024). World Population Prospects 2024, Online Edition.';
const license = 'CC BY 3.0 IGO';
const licenseUrl = 'https://creativecommons.org/licenses/by/3.0/igo/';
const ages = [0, 1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];
const sexOrder = ['both', 'male', 'female'];
const sexColumns = new Map([['3', 0], ['1', 1], ['2', 2]]);
const countryRows = new Map();

const csvStream = createReadStream(input);
const dataStream = input.endsWith('.gz') ? createGunzip() : csvStream;
const lines = createInterface({ input: dataStream, crlfDelay: Infinity });

function splitCsv(line) {
  if (!line.includes('"')) return line.split(',');
  return line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(field =>
    field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field,
  );
}

async function readRows() {
  const requiredColumns = ['ISO2_code', 'Variant', 'Time', 'SexID', 'AgeGrpStart', 'ex'];
  let columns;
  for await (const line of lines) {
    if (!columns) {
      const header = splitCsv(line.replace(/^\uFEFF/, ''));
      columns = requiredColumns.map(column => header.indexOf(column));
      if (columns.includes(-1)) throw new Error('Input does not have the WPP2024 abridged life-table CSV columns.');
      continue;
    }

    // WPP sorts by territory and year, so the full stream needs to be read.
    if (!line.includes(`,${dataYear},`)) continue;
    const row = splitCsv(line);
    const [country, variant, year, sex, age, ex] = columns.map(column => row[column]);
    if (year !== String(dataYear) || variant !== 'Medium' || !/^[A-Z]{2}$/.test(country)) continue;

    const sexColumn = sexColumns.get(sex);
    const ageColumn = ages.indexOf(Number(age));
    const expectancy = Number(ex);
    if (sexColumn === undefined || !age || ageColumn < 0 || !ex || !Number.isFinite(expectancy) || expectancy <= 0) {
      throw new Error(`Invalid life-table value for ${country}, ${dataYear}, sex ${sex}, age ${age}.`);
    }

    if (!countryRows.has(country)) {
      countryRows.set(country, sexOrder.map(() => Array(ages.length).fill(null)));
    }
    const ageRows = countryRows.get(country)[sexColumn];
    if (ageRows[ageColumn] !== null) {
      throw new Error(`Multiple rows for ${country}, ${dataYear}, sex ${sex}, age ${age}.`);
    }
    ageRows[ageColumn] = expectancy;
  }

  if (countryRows.size < 190) throw new Error(`Only ${countryRows.size} countries or territories found for ${dataYear}.`);
  for (const [country, sexRows] of countryRows) {
    if (sexRows.some(ageRows => ageRows.includes(null))) {
      throw new Error(`Incomplete life table for ${country}, ${dataYear}.`);
    }
  }
}

try {
  await Promise.all([
    readRows(),
    ...(dataStream === csvStream ? [] : [pipeline(csvStream, dataStream)]),
  ]);
} finally {
  lines.close();
  dataStream.destroy();
  csvStream.destroy();
}

const metadata = { dataYear, sourceUrl, sourceFileUrl, citation, license, licenseUrl, ages, sexOrder };
const countries = [...countryRows.entries()].sort(([left], [right]) => left.localeCompare(right, 'en'));
const countryLines = countries.map(([code, rows]) => `  ${JSON.stringify(code)}: ${JSON.stringify(rows)}`);
const snapshot = `${JSON.stringify(metadata, null, 2).slice(0, -2)},\n "countries": {\n${countryLines.join(',\n')}\n }\n}\n`;
const destination = new URL('../data/wpp2024-life-table.json', import.meta.url);
const temporary = new URL(`./.wpp2024-life-table-${randomUUID()}.tmp`, destination);
try {
  await writeFile(temporary, snapshot, { encoding: 'utf8', flag: 'wx' });
  await rename(temporary, destination);
} finally {
  await rm(temporary, { force: true });
}
console.log(`Wrote WPP ${dataYear} life tables for ${countries.length} countries and territories.`);
