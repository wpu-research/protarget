/** Formats a decimal string without converting it to a float: integer part via BigInt, fraction kept as text. */
export function formatDecimal(value: string, locale: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return value;
  const separator = new Intl.NumberFormat(locale).formatToParts(1.5).find(part => part.type === 'decimal')?.value ?? '.';
  const fraction = (match[3] ?? '').replace(/0+$/, '').padEnd(2, '0');
  return `${match[1]}${new Intl.NumberFormat(locale).format(BigInt(match[2]))}${separator}${fraction}`;
}

/** Tam sayı/ondalık metni yerel gruplamayla biçimler (float'a çevirmeden); sıfır olmayan ondalıklar korunur, zorunlu ondalık yoktur. */
export function formatCount(value: string, locale: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return value;
  const separator = new Intl.NumberFormat(locale).formatToParts(1.5).find(part => part.type === 'decimal')?.value ?? '.';
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  return `${match[1]}${new Intl.NumberFormat(locale).format(BigInt(match[2]))}${fraction ? `${separator}${fraction}` : ''}`;
}
/** Yüzde: TR "%25", EN "25%". Tek ortak biçimlendirici. */
export function formatPercent(value: number, locale: string): string {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
  return locale.startsWith('tr') ? `%${number}` : `${number}%`;
}
