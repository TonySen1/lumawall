// The media server uses a fresh origin on every launch. Restore the wallpaper's
// own storage synchronously before any of its scripts execute.
(function (endpoint, entries) {
  const values = new Map(entries);
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(endpoint) : null;
  function apply([key, value]) {
    if (key === null) values.clear();
    else if (value === null) values.delete(key);
    else values.set(key, value);
  }
  function write(key, value) {
    if (key !== null && (values.get(key) ?? null) === value) return;
    // Commit in call order, including a last change just before the frame closes.
    const request = new XMLHttpRequest();
    request.open("POST", endpoint, false);
    request.setRequestHeader("Content-Type", "application/json");
    const change = [key, value];
    request.send(JSON.stringify(change));
    if (request.status === 413) throw new DOMException("Storage quota exceeded", "QuotaExceededError");
    if (request.status !== 200) throw new DOMException("Could not save wallpaper settings", "UnknownError");
    apply(change);
    channel?.postMessage(change);
  }
  const methods = {
    getItem(key) { return values.get(String(key)) ?? null; },
    setItem(key, value) { write(String(key), String(value)); },
    removeItem(key) { write(String(key), null); },
    clear() { write(null, null); },
    key(index) { return Array.from(values.keys())[index >>> 0] ?? null; },
  };
  const storage = new Proxy(Object.create(Storage.prototype), {
    get(target, key) {
      if (key === "length") return values.size;
      if (Object.hasOwn(methods, key)) return methods[key];
      if (values.has(key)) return values.get(key);
      return Reflect.get(target, key);
    },
    set(_, key, value) { methods.setItem(key, value); return true; },
    deleteProperty(_, key) { methods.removeItem(key); return true; },
    has(target, key) { return values.has(key) || Reflect.has(target, key); },
    ownKeys() { return Array.from(values.keys()); },
    getOwnPropertyDescriptor(_, key) {
      if (values.has(key)) return { configurable: true, enumerable: true, writable: true, value: values.get(key) };
    },
  });
  if (channel) channel.onmessage = ({ data }) => {
    const [key, newValue] = data;
    const oldValue = values.get(key) ?? null;
    apply(data);
    const event = new StorageEvent("storage", { key, oldValue, newValue, url: location.href });
    Object.defineProperty(event, "storageArea", { value: storage });
    window.dispatchEvent(event);
  };
  Object.defineProperty(window, "localStorage", { configurable: true, get: () => storage });
})
