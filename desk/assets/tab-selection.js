// Keep the form small so a large file cannot crowd out the tab's AI settings.
// IndexedDB is origin-wide. Store ciphertext there and keep its key in this tab.
const FILE = "trial-desk.file.v1";
const FORM = "trial-desk.form.v1";
const SCORE = "trial-desk.score.v1";

async function largeFile(operation) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("trial-desk.files", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      const request = operation(tx.objectStore("files"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

function cipherKey(bytes) {
  return crypto.subtle.importKey("raw", Uint8Array.from(bytes), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function clearSelection() {
  const previous = sessionStorage.getItem(FILE);
  sessionStorage.removeItem(FILE);
  sessionStorage.removeItem(FORM);
  const id = JSON.parse(previous)?.id;
  if (id) return largeFile(store => store.delete(id));
}

export async function saveFile(name, text, sample, pending = false) {
  await clearSelection();
  if (text.length < 2 * 1024 * 1024) {
    try {
      sessionStorage.setItem(FILE, JSON.stringify({ name, text, sample, pending }));
      return;
    } catch { /* Try the larger store if session storage is nearly full. */ }
  }
  const id = crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cipherKey(bytes), new TextEncoder().encode(text));
  await largeFile(store => store.put({ encrypted, iv }, id));
  try {
    sessionStorage.setItem(FILE, JSON.stringify({ name, sample, id, bytes: [...bytes] }));
  } catch (error) {
    await largeFile(store => store.delete(id));
    throw error;
  }
}

export async function readFile() {
  const file = JSON.parse(sessionStorage.getItem(FILE));
  if (file?.id) {
    const { encrypted, iv } = await largeFile(store => store.get(file.id));
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await cipherKey(file.bytes), encrypted);
    file.text = new TextDecoder().decode(plain);
  }
  return file;
}

export function tabFields(fields, score = false) {
  const key = score ? SCORE : FORM;
  function save() {
    const values = Object.fromEntries(fields.map(field => [field.id || field.name, field.value]));
    sessionStorage.setItem(key, JSON.stringify(values));
  }
  function restore() {
    const values = JSON.parse(sessionStorage.getItem(key)) || {};
    for (const field of fields) {
      const value = values[field.id || field.name];
      if (typeof value === "string") field.value = value;
    }
  }
  return { save, restore };
}
