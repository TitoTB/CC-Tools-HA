import { translateGeneratedMessage } from './language.js';

export async function sendTelegram(config, text, options = {}) {
  if (!config.telegram.enabled || !config.telegram.botToken || !config.telegram.chatId) {
    return { sent: false, message: 'Telegram no configurado.' };
  }

  const url = `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`;
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.telegram.chatId,
        text: translateGeneratedMessage(text, config),
        parse_mode: options.parseMode,
        disable_web_page_preview: true
      }),
      signal: AbortSignal.timeout(15_000)
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new Error(timedOut
      ? 'Telegram tardó demasiado en responder. Revisa la conexión e inténtalo de nuevo.'
      : `No se pudo contactar con Telegram: ${error?.message || String(error)}`);
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.ok === false) {
    throw new Error(body.description || `Telegram respondió con HTTP ${response.status}`);
  }
  return { sent: true };
}
