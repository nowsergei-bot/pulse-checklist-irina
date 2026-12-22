// Даты PROspeaking показываются по московскому времени.
const MSK = 'Europe/Moscow';
export function dateTime(value: string | null) {
  if (!value) return 'дата не указана';
  return new Date(value).toLocaleString('ru-RU', { timeZone: MSK, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function dateOnly(value: string) {
  return new Date(value).toLocaleDateString('ru-RU', { timeZone: MSK, day: '2-digit', month: '2-digit', year: 'numeric' });
}
