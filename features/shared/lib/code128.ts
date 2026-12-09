/**
 * Code 128 (code set B) as inline SVG: no dependency, rendered on the server
 * for tickets and tags (dossier 7.2). Set B covers ASCII 32 to 127, which is
 * every ticket, piece and rack code this system prints.
 */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221',
  '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321',
  '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131',
  '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232',
]
const STOP = '2331112'
const START_B = 104

/** Symbol values for a text: start B, one value per character, the mod-103 check symbol. */
export function code128Values(text: string): number[] {
  if (!text) throw new Error('Nothing to encode.')
  const values = [START_B]
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code < 32 || code > 127) throw new Error('Code 128 B cannot encode that character.')
    values.push(code - 32)
  }
  const check = values.reduce((sum, value, i) => sum + value * (i === 0 ? 1 : i), 0) % 103
  return [...values, check]
}

/** Bar and space widths in modules, starting with a bar. */
export function code128Widths(text: string): number[] {
  return (code128Values(text).map((v) => PATTERNS[v]).join('') + STOP).split('').map(Number)
}

/** An SVG barcode with a 10-module quiet zone each side. `height` and `moduleWidth` are in SVG user units. */
export function code128Svg(text: string, opts: { height?: number; moduleWidth?: number; className?: string } = {}): string {
  const widths = code128Widths(text)
  const m = opts.moduleWidth ?? 1
  const height = opts.height ?? 40
  const quiet = 10 * m
  let x = quiet
  let bars = ''
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars += `<rect x="${x}" y="0" width="${w * m}" height="${height}"/>`
    x += w * m
  })
  const total = x + quiet
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${height}" preserveAspectRatio="none" role="img" aria-label="Barcode ${text.replace(/[<>&"]/g, '')}"${opts.className ? ` class="${opts.className}"` : ''} shape-rendering="crispEdges" fill="#000">${bars}</svg>`
}
