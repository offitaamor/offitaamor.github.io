// Repository port for the web build. An iOS host may substitute load and commit.
export function openKitchenStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('daegu-table-kitchen-step50', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('profiles');
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('SAVE_FAILED'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve({
        load() {
          return new Promise((done, fail) => {
            const read = db.transaction('profiles').objectStore('profiles').get('main');
            read.onsuccess = () => done(read.result ?? null);
            read.onerror = () => fail(read.error);
          });
        },
        commit(previous, next) {
          return new Promise((done, fail) => {
            const tx = db.transaction('profiles', 'readwrite');
            const slot = tx.objectStore('profiles');
            const read = slot.get('main');
            let conflict = false;
            read.onsuccess = () => {
              const current = read.result;
              const matches = previous === null ? current === undefined :
                current?.profileId === previous.profileId && current?.revision === previous.revision;
              if (!matches) {
                conflict = true;
                tx.abort();
              } else {
                if (current && current.version < next.version) slot.put(current, 'backup-v' + current.version);
                slot.put(next, 'main');
              }
            };
            tx.oncomplete = () => done();
            tx.onabort = () => fail(new Error(conflict ? 'SAVE_CONFLICT' : 'SAVE_FAILED'));
          });
        }
      });
    };
  });
}
