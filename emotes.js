// The host owns authenticated catalogue access. Only approved image bytes cross into the game frame.
const validId = id => typeof id === 'string' && /^[a-z0-9_-]{1,80}$/i.test(id);
const pageSize = 12;
const maxImageBytes = 4 * 1024 * 1024;
const imageTypes = new Set(['image/webp', 'image/png', 'image/jpeg', 'image/gif', 'image/avif']);

function imageUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed : null;
  } catch {
    return null;
  }
}

async function imageData(url) {
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const length = response.headers.get('content-length');
  if (!response.ok || response.redirected || (response.url && imageUrl(response.url)?.origin !== imageUrl(url)?.origin) ||
      !imageTypes.has(type) || (length !== null && Number(length) > maxImageBytes)) {
    await response.body?.cancel?.();
    throw Error('EMOTE_UNAVAILABLE');
  }
  let blob;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxImageBytes) {
          await reader.cancel();
          throw Error('EMOTE_UNAVAILABLE');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    blob = new Blob(chunks, { type });
  } else {
    // Some native hosts expose only a Blob response. Require a bounded download there.
    if (length === null || !/^\d+$/.test(length)) throw Error('EMOTE_UNAVAILABLE');
    blob = await response.blob();
    if (blob.size > maxImageBytes) throw Error('EMOTE_UNAVAILABLE');
  }
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('EMOTE_UNAVAILABLE'));
    reader.onload=()=>resolve(reader.result);
    reader.readAsDataURL(blob);
  });
}
export function createEmoteLibrary({list,lookup,urlFor,readImage=imageData,allowedImageOrigins=[]}) {
  const origins = new Set(allowedImageOrigins.map(origin => imageUrl(origin)?.origin).filter(Boolean));
  let request, expires=0;
  const byId=new Map();
  async function catalog() {
    if (!request || Date.now()>=expires) {
      expires=Date.now()+60000;
      request=Promise.resolve().then(list).then(groups=>{
        const rows=(Array.isArray(groups)?groups:[]).flatMap(group=>Array.isArray(group?.emojis)?group.emojis:[group])
          .filter(row=>row && validId(row.id) && !row.deletedAt && typeof row.name==='string' && row.name.length>0);
        byId.clear();
        for (const row of rows) byId.set(row.id,row);
        return rows;
      })
        .catch(error=>{request=undefined;throw error;});
    }
    return request;
  }
  return async args=>{
    if (args.id !== undefined) {
      if (!validId(args.id)) throw Error('INVALID_EMOTE');
      const row=(Date.now()<expires && byId.get(args.id)) ||
        (await lookup([args.id])).find(item=>item.id===args.id && !item.deletedAt);
      if (!row) throw Error('EMOTE_UNAVAILABLE');
      const canonical = imageUrl(urlFor(row.id));
      if (!canonical) throw Error('EMOTE_UNAVAILABLE');
      const alternate = imageUrl(row.imageUrl);
      if (alternate && alternate.href !== canonical.href &&
          (alternate.origin === canonical.origin || origins.has(alternate.origin))) {
        try { return await readImage(alternate.href); } catch { /* Try the canonical image. */ }
      }
      return readImage(canonical.href);
    }
    const query=typeof args.query==='string' ? args.query.trim().slice(0,64).toLowerCase() : '';
    const offset=args.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset<0) throw Error('INVALID_EMOTE');
    const rows=(await catalog()).filter(row=>row.name.toLowerCase().includes(query));
    return {items:rows.slice(offset,offset+pageSize).map(({id,name,isAnimated})=>({id,name:name.slice(0,48),animated:!!isAnimated})),
      next:offset+pageSize<rows.length ? offset+pageSize : null};
  };
}
