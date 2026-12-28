import snapshot from '../data/wpp2024-life-table.json' with { type: 'json' };

const daysPerYear = 365.2425;
const millisecondsPerDay = 24 * 60 * 60 * 1000;
const sexIndex = new Map(snapshot.sexOrder.map((sex, index) => [sex, index]));
const regionNames = new Intl.DisplayNames('ru', { type: 'region' });
const countries = Object.keys(snapshot.countries)
  .map(code => ({ code, name: regionNames.of(code) }))
  .sort((first, second) => first.name.localeCompare(second.name, 'ru'));

/** Lists the countries and territories that have data in the bundled table. */
export function lifeCountries() {
  return countries.map(country => ({ ...country }));
}

function calendarDay(year, month, day) {
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, day);
  return value;
}

function parseBirthDate(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = calendarDay(year, month, day);
  return date.toISOString().slice(0, 10) === value ? date : null;
}

function remainingAtAge(rows, age) {
  if (!rows) return null;
  const next = snapshot.ages.findIndex(boundary => boundary >= age);
  if (next < 0) return null;
  if (snapshot.ages[next] === age) return rows[next];

  const previousAge = snapshot.ages[next - 1];
  const fraction = (age - previousAge) / (snapshot.ages[next] - previousAge);
  return rows[next - 1] + (rows[next] - rows[next - 1]) * fraction;
}

/** Uses period life expectancy at the current completed age, in years. */
export function estimateLife(profile, date = new Date()) {
  const birth = parseBirthDate(profile?.birthDate);
  if (!birth || !(date instanceof Date) || !Number.isFinite(date.getTime())) return null;

  const month = birth.getUTCMonth() + 1;
  const day = birth.getUTCDate();
  const currentYear = date.getFullYear();
  const today = calendarDay(currentYear, date.getMonth() + 1, date.getDate());
  if (today < birth) return null;

  const birthdayThisYear = calendarDay(currentYear, month, day);
  const age = currentYear - birth.getUTCFullYear() - Number(today < birthdayThisYear);
  const daysLived = (today - birth) / millisecondsPerDay;
  const country = typeof profile.country === 'string' && /^[a-z]{2}$/i.test(profile.country)
    ? profile.country.toUpperCase()
    : '';
  const countryRows = Object.hasOwn(snapshot.countries, country) ? snapshot.countries[country] : null;
  const remainingYears = remainingAtAge(countryRows?.[sexIndex.get(profile.sex)], age);
  const birthdayAtAge = calendarDay(birth.getUTCFullYear() + age, month, day);
  const localBirthday = new Date(0);
  localBirthday.setFullYear(birth.getUTCFullYear() + age, month - 1, day);
  localBirthday.setHours(0, 0, 0, 0);
  const countdownUntil = remainingYears === null ? null
    : new Date(localBirthday.getTime() + remainingYears * daysPerYear * millisecondsPerDay).toISOString();

  return {
    age,
    weeksLived: Math.floor(daysLived / 7),
    remainingYears,
    horizonWeeks: remainingYears === null ? null : Math.round(((birthdayAtAge - birth) / millisecondsPerDay + remainingYears * daysPerYear) / 7),
    countdownUntil,
    dataYear: remainingYears === null ? null : snapshot.dataYear,
    sourceUrl: remainingYears === null ? null : snapshot.sourceUrl,
    countryName: countryRows ? regionNames.of(country) : null,
  };
}
