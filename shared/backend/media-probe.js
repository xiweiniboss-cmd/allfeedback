// 探测每个候选视频地址的大小（Range: bytes=0-0，从 Content-Range 读总长；不支持 Range 时退回 Content-Length）
const MAX_SANE_VIDEO_BYTES = 500 * 1024 * 1024;
// 探测结果仅供排序、展示和选路，下载端仍须验证实际响应。
const PROBE_TIMEOUT_MS = 1800;
async function probeSize(url, signal) {
  try {
    const resp = await fetchAllowedHops(url, {
      method: 'GET',
      headers: { ...DL_HEADERS, Range: 'bytes=0-0', 'Accept-Encoding': 'identity' },
      signal,
    }, isDownloadUrl);
    if (!resp) return null;
    await resp.body?.cancel().catch(()=>{});
    if (/html|json/i.test(resp.headers.get('content-type') || '') ||
        (resp.headers.get('content-encoding') || 'identity') !== 'identity') return null;
    const cr = /^bytes 0-0\/(\d+)$/.exec(resp.headers.get('content-range') || '');
    const size = resp.status === 206 && cr ? Number(cr[1]) :
      resp.status === 200 ? Number(resp.headers.get('content-length')) : 0;
    if (!Number.isSafeInteger(size) || size <= 0) return null;
    return { size, etag: resp.status === 206 ? resp.headers.get('etag') : null };
  } catch {
    return null;
  }
}

// 按原顺序选首个正常大小的地址。确定首选后不等慢备用源，未测完的仍可在下载时尝试。
async function rankVideosBySize(videos, clock) {
  if (!Array.isArray(videos) || !videos.length) return { videos: videos || [], sizes: [], oversize: false };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), clock ? clock.limit(PROBE_TIMEOUT_MS) : PROBE_TIMEOUT_MS);
  const sizes = videos.map(() => null);
  try {
    for (let start = 0; start < videos.length && !ctrl.signal.aborted; start += 3) {
      const probes = videos.slice(start, start + 3).map(url => probeSize(url, ctrl.signal));
      for (const [offset, probe] of probes.entries()) {
        const info = await probe;
        if (!info) continue;
        const i = start + offset;
        sizes[i] = info.size;
        if (info.size < MAX_SANE_VIDEO_BYTES) {
          const order = [i, ...videos.map((_, j) => j).filter(j => j !== i)];
          return { videos: order.map(j => videos[j]), sizes: order.map(j => sizes[j]),
            etag: info.etag, oversize: false };
        }
      }
    }
    return { videos, sizes, oversize: sizes[0] >= MAX_SANE_VIDEO_BYTES };
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}
