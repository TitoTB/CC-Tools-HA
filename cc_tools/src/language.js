import { translateText } from '../public/assets/i18n.js';

export function normalizeInterface(value = {}) {
  return { language: ['auto','es','en'].includes(value?.language) ? value.language : 'auto',
    detectedLanguage: value?.detectedLanguage === 'en' ? 'en' : 'es' };
}
export function configuredLanguage(config = {}) {
  const settings = normalizeInterface(config.interface);
  return settings.language === 'auto' ? settings.detectedLanguage : settings.language;
}
export function translateGeneratedMessage(text, config = {}) {
  const language = configuredLanguage(config);
  if (language === 'es') return text;
  const lines = String(text).split('\n');
  const titleLine = /CC Tools: (?:Diseño descargado|Boost aplicado|Comentario|Descarga de diseño fallida|Falló Impulsar diseños|No se pudo añadir a la colección|No se pudo canjear el objetivo|Objetivo canjeado|Impresión)/.test(lines[0]);
  return lines.map((line, index) => {
    if (index === 1 && titleLine) return line;
    const header = line.match(/^(.*?CC Tools:\s*)(.*)$/);
    return header ? header[1] + translateText(header[2], language) : translateText(line, language);
  }).join('\n');
}
