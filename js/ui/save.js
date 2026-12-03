// Handing a file to the user: the share sheet where the browser has one (on the iPhone it
// offers Save to Files), otherwise an ordinary download.

/**
 * @param {Blob} blob
 * @param {string} name file name
 * @returns {Promise<'shared'|'downloaded'|'cancelled'>}
 */
export async function offerFile(blob, name) {
  return offerFiles([new File([blob], name, { type: blob.type })], name);
}

/**
 * Several files at once: one share sheet holding them all (on the iPhone, Save to Files saves them
 * together), otherwise a download each. Call it straight from a tap, with the files already made:
 * the share sheet is only offered in answer to the user.
 * @param {File[]} files
 * @param {string} [title] for the share sheet
 * @returns {Promise<'shared'|'downloaded'|'cancelled'>}
 */
export async function offerFiles(files, title) {
  try {
    if (navigator.canShare && navigator.canShare({ files })) {
      await navigator.share(title ? { files, title } : { files });
      return 'shared';
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
    // Sharing failed for another reason: fall back to downloads.
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return 'downloaded';
}

/**
 * A file name with the local date and time, such as timegrapher-live-20261116-143005.wav.
 * @param {string} prefix
 * @param {string} extension without the dot
 * @param {Date} [date]
 */
export function stampedName(prefix, extension, date = new Date()) {
  const pad = (/** @type {number} */ v) => String(v).padStart(2, '0');
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${prefix}-${day}-${time}.${extension}`;
}
