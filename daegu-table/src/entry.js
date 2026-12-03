import { boot } from './ui.js';

void boot();

if ('serviceWorker' in navigator && window.isSecureContext) {
  // Home-screen installs keep their existing scope. The next document load uses the new shell.
  navigator.serviceWorker.register('./sw.js').catch(error => {
    console.warn('오프라인 준비에 실패했습니다.', error.message);
  });
}
