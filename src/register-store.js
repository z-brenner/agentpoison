// Where the register of copies is kept, and how it is backed up.
//
// Version 0.3 kept it in localStorage, which a browser can clear: when the
// user clears site data, and in Safari after seven days without a visit to
// the site (in a browser tab; not for a site added to the Dock or Home
// Screen). Without the register, a copy ID found later cannot be tied to a
// recipient. So, from version 0.4:
//   1. The register lives in IndexedDB, and the app asks the browser to keep
//      the site's storage ("persistent storage"), which stops automatic
//      clean-up when the disk runs low. Nothing stops a user clearing it.
//   2. In Chrome and Edge the user can choose a file (on the firm's drive,
//      say) that is rewritten after every copy.
//   3. Everywhere else, the page shows how many copies have not been saved
//      to a backup and offers the backup as a download.
//   4. A backup can be restored into an empty or older register.
// Nothing here makes a network request.

const DB = 'agentpoison';
const STORE = 'kv';

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB is blocked'));
  });
}

let dbPromise = null;
const db = () => (dbPromise ??= openDb());

async function idbGet(key) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = d.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function idbDelete(key) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const ls = {
  get(key) {
    try {
      const v = localStorage.getItem(`agentpoison.${key}`);
      return v === null ? null : JSON.parse(v);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`agentpoison.${key}`, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(`agentpoison.${key}`);
    } catch {
      /* ignore */
    }
  },
};

/**
 * @returns {Promise<{ledger:object[]|null, legacy:object[]|null, meta:object, backend:'indexeddb'|'localstorage'}>}
 *   ledger: the chained register, or null if there is none yet; legacy: the
 *   pre-0.2 unchained list, for migration
 */
export async function loadRegister() {
  try {
    let ledger = await idbGet('ledger');
    const meta = (await idbGet('meta')) ?? {};
    if (!ledger) {
      // Move a 0.2/0.3 register out of localStorage, then check the move
      // before removing the old copy.
      const old = ls.get('ledger2');
      if (Array.isArray(old)) {
        await idbSet('ledger', old);
        const back = await idbGet('ledger');
        if (Array.isArray(back) && back.length === old.length) ls.remove('ledger2');
        ledger = back;
      }
    }
    return { ledger: ledger ?? null, legacy: ls.get('ledger'), meta, backend: 'indexeddb' };
  } catch {
    return { ledger: ls.get('ledger2'), legacy: ls.get('ledger'), meta: ls.get('registerMeta') ?? {}, backend: 'localstorage' };
  }
}

/** Saves the register. Returns false if the browser refused to store it. */
export async function saveRegister(ledger, backend) {
  if (backend === 'indexeddb') {
    try {
      await idbSet('ledger', ledger);
      return true;
    } catch {
      /* fall through */
    }
  }
  return ls.set('ledger2', ledger);
}

export async function saveMeta(meta, backend) {
  if (backend === 'indexeddb') {
    try {
      await idbSet('meta', meta);
      return;
    } catch {
      /* fall through */
    }
  }
  ls.set('registerMeta', meta);
}

export async function clearRegister() {
  ls.remove('ledger2');
  ls.remove('ledger');
  try {
    await idbDelete('ledger');
  } catch {
    /* ignore */
  }
}

/** Asks the browser not to clear this site's storage automatically. Call from a click. */
export async function askToPersist() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

export async function isPersisted() {
  try {
    return navigator.storage?.persisted ? await navigator.storage.persisted() : null;
  } catch {
    return null;
  }
}

// ---- a backup file the browser keeps writing (Chrome, Edge) --------------------

export const canMirror = () => typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';

/** Asks the user for a file to keep the register in. Call from a click. */
export async function chooseMirror() {
  const handle = await window.showSaveFilePicker({
    suggestedName: 'agentpoison-register.json',
    types: [{ description: 'AgentPoison register', accept: { 'application/json': ['.json'] } }],
  });
  await idbSet('mirror', handle);
  return handle;
}

export async function getMirror() {
  try {
    return (await idbGet('mirror')) ?? null;
  } catch {
    return null;
  }
}

export async function forgetMirror() {
  try {
    await idbDelete('mirror');
  } catch {
    /* ignore */
  }
}

/**
 * 'granted', 'prompt' (needs a click to reconnect) or 'denied'.
 * @param {FileSystemFileHandle} handle
 * @param {boolean} [ask]  ask the user (only from a click)
 */
export async function mirrorPermission(handle, ask = false) {
  try {
    const opts = { mode: 'readwrite' };
    const state = await handle.queryPermission(opts);
    if (state === 'granted' || !ask) return state;
    return await handle.requestPermission(opts);
  } catch {
    return 'denied';
  }
}

/** Rewrites the backup file. Throws if the browser refuses. */
export async function writeMirror(handle, text) {
  const w = await handle.createWritable();
  await w.write(new Blob([text], { type: 'application/json' }));
  await w.close();
}
