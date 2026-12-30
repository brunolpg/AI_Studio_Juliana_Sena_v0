/**
 * Utilitário client/server-safe para feriados aplicáveis em Salvador-BA:
 * - Feriados nacionais fixos
 * - Feriados estaduais da Bahia e municipais de Salvador-BA
 * - Feriados móveis calculados dinamicamente via algoritmo de Páscoa (Meeus/Jones/Butcher)
 */

const FIXED_SALVADOR_HOLIDAYS: Record<string, string> = {
  // Nacionais fixos
  "01-01": "Confraternização Universal",
  "04-21": "Tiradentes",
  "05-01": "Dia do Trabalho",
  "09-07": "Independência do Brasil",
  "10-12": "Nossa Senhora Aparecida",
  "11-02": "Finados",
  "11-15": "Proclamação da República",
  "11-20": "Dia Nacional de Zumbi e da Consciência Negra",
  "12-25": "Natal",
  // Estaduais (BA) e Municipais (Salvador-BA) fixos
  "06-24": "São João",
  "07-02": "Independência da Bahia",
  "12-08": "Nossa Senhora da Conceição da Praia",
};

const yearlyHolidayCache = new Map<number, Record<string, string>>();

const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Calcula a data do Domingo de Páscoa no calendário gregoriano (Meeus/Jones/Butcher)
 * usando UTC ao meio-dia para eliminar qualquer desvio de fuso horário ou DST.
 */
function getEasterDateUtc(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;

  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

function formatUtcDateIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDaysUtc(baseDate: Date, offsetDays: number): string {
  const shifted = new Date(baseDate.getTime() + offsetDays * 86_400_000);
  return formatUtcDateIso(shifted);
}

/**
 * Retorna mapa completo `YYYY-MM-DD -> Nome do Feriado` para um ano em Salvador-BA.
 */
export function getSalvadorHolidaysForYear(year: number): Record<string, string> {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) {
    return {};
  }

  const cached = yearlyHolidayCache.get(year);
  if (cached) {
    return cached;
  }

  const holidays: Record<string, string> = {};

  for (const [mmdd, name] of Object.entries(FIXED_SALVADOR_HOLIDAYS)) {
    holidays[`${year}-${mmdd}`] = name;
  }

  const easter = getEasterDateUtc(year);
  const movableHolidays: Array<[number, string]> = [
    [-48, "Segunda-feira de Carnaval"],
    [-47, "Terça-feira de Carnaval"],
    [-2, "Sexta-feira Santa"],
    [0, "Domingo de Páscoa"],
    [60, "Corpus Christi"],
  ];

  for (const [offset, name] of movableHolidays) {
    const iso = addDaysUtc(easter, offset);
    if (holidays[iso]) {
      holidays[iso] = `${holidays[iso]} / ${name}`;
    } else {
      holidays[iso] = name;
    }
  }

  yearlyHolidayCache.set(year, holidays);
  return holidays;
}

/**
 * Retorna o nome do feriado em Salvador-BA para a data `YYYY-MM-DD`, ou `null` se não for feriado.
 */
export function getSalvadorHoliday(dateStr: string): string | null {
  if (!dateStr) return null;
  const match = DATE_REGEX.exec(dateStr.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const holidays = getSalvadorHolidaysForYear(year);
  return holidays[dateStr.trim()] ?? null;
}

/**
 * Verifica se a data `YYYY-MM-DD` é feriado aplicável em Salvador-BA.
 */
export function isSalvadorHoliday(dateStr: string): boolean {
  return getSalvadorHoliday(dateStr) !== null;
}

/**
 * Retorna todos os feriados de Salvador-BA em um determinado mês (`month`: 1 a 12).
 */
export function getHolidaysForMonth(year: number, month: number): Record<string, string> {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return {};
  }

  const prefix = `${year}-${String(month).padStart(2, "0")}-`;
  const allForYear = getSalvadorHolidaysForYear(year);
  const result: Record<string, string> = {};

  for (const [dateStr, name] of Object.entries(allForYear)) {
    if (dateStr.startsWith(prefix)) {
      result[dateStr] = name;
    }
  }

  return result;
}
