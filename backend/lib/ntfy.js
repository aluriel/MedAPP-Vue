// HTTP headers must be printable ASCII; ntfy's Title/Priority/Tags headers
// support RFC 2047 encoded-words for anything else (Turkish task names use
// characters like ş/ı/ğ that fall outside Latin-1, which fetch would
// otherwise reject outright when setting the header).
function encodeHeader(value) {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, 'utf-8').toString('base64')}?=`;
}

async function sendNtfy({ baseUrl, topic, title, message }) {
  const url = `${baseUrl || process.env.NTFY_BASE_URL || 'https://ntfy.sh'}/${topic}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Title': encodeHeader(title || 'MedAPP'),
      'Content-Type': 'text/plain; charset=utf-8',
    },
    body: message || '',
  });
  if (!res.ok) throw new Error(`ntfy responded ${res.status}`);
}

module.exports = { sendNtfy };
