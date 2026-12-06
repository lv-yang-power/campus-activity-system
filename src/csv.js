// Quote every cell, including headers. Quoting alone does not stop spreadsheet formulas.
function csvCell(value, { text = false } = {}) {
  let content = value === null || value === undefined ? '' : String(value);
  const leading = content.match(/^[\s\p{Cc}\p{Cf}]*/u)[0];
  const dangerous = /^[=+\-@]/.test(content.slice(leading.length)) || /[\p{Cc}\p{Cf}]/u.test(leading);
  // A literal apostrophe is a text marker, never an ="..." formula. Preserve leading zeros
  // and long identifiers; readers that do not interpret the marker may display it.
  if (content && (text || dangerous)) content = `'${content}`;
  return `"${content.replace(/"/g, '""')}"`;
}

function stringifyCsv(headers, rows, { textColumns = [] } = {}) {
  const textIndexes = new Set(textColumns);
  const lines = [headers.map((header) => csvCell(header)).join(',')];
  for (const row of rows) {
    lines.push(headers.map((_header, index) => csvCell(row[index], { text: textIndexes.has(index) })).join(','));
  }
  return String.fromCharCode(0xFEFF) + lines.join('\r\n') + '\r\n';
}

module.exports = { csvCell, stringifyCsv };
