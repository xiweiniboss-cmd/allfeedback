// A decompressed 206 or an unrelated slice cannot be appended to a local file.
// Accept a shorter prefix of the requested interval (some CDNs cap each part).
function validMediaPart(response, request) {
  const headers = response.headers;
  if ((headers.get('Content-Encoding') || 'identity').toLowerCase() !== 'identity') return false;
  const actual = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(headers.get('Content-Range') || '');
  const wanted = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') || '');
  if (!actual || !wanted || !(wanted[1] || wanted[2])) return false;
  const start = Number(actual[1]), end = Number(actual[2]);
  const total = actual[3] === '*' ? null : Number(actual[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) return false;
  if (total !== null && (!Number.isSafeInteger(total) || end >= total)) return false;
  const length = headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) !== end - start + 1)) return false;
  if (wanted[1]) return start === Number(wanted[1]) && (!wanted[2] || end <= Number(wanted[2]));
  return total !== null && start === Math.max(0, total - Number(wanted[2])) && end === total - 1;
}
