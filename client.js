// Генерация fingerprint
function getFingerprint() {
  const components = [
    navigator.userAgent,
    screen.width + 'x' + screen.height,
    screen.colorDepth,
    new Date().getTimezoneOffset(),
    navigator.language,
    !!navigator.hardwareConcurrency
  ];
  return components.join('|');
}

// Отправка fingerprint в заголовках
(function() {
  const fp = getFingerprint();
  
  const origFetch = window.fetch;
  window.fetch = function(...args) {
    if (args[1] && typeof args[1] === 'object') {
      args[1].headers = args[1].headers || {};
      args[1].headers['X-Fingerprint'] = fp;
    } else if (args[1] === undefined) {
      args[1] = { headers: { 'X-Fingerprint': fp } };
    } else {
      args[1].headers = { ...args[1].headers, 'X-Fingerprint': fp };
    }
    return origFetch.apply(this, args);
  };

  const origXHR = window.XMLHttpRequest;
  window.XMLHttpRequest = function() {
    const xhr = new origXHR();
    const origOpen = xhr.open;
    xhr.open = function(method, url, async, user, password) {
      origOpen.call(this, method, url, async, user, password);
      this.setRequestHeader('X-Fingerprint', fp);
    };
    return xhr;
  };
})();

// Защита от F12 с предупреждением и блокировкой
(function() {
  let devToolsOpen = false;
  let warningShown = false;
  
  function showWarning() {
    if (warningShown) return;
    warningShown = true;
    
    const overlay = document.createElement('div');
    overlay.id = 'devtools-warning';
    overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.95);z-index:10000;display:flex;align-items:center;justify-content:center;flex-direction:column;color:#e5e1d8;font-family:Inter,sans-serif;';
    overlay.innerHTML = `
      <div style="background:#1b2029;border:2px solid #c9524a;border-radius:8px;padding:40px;max-width:500px;text-align:center;">
        <h2 style="color:#c9524a;font-family:Oswald;">⚠️ ОБНАРУЖЕНА ПОПЫТКА ОТКРЫТИЯ DEVTOOLS</h2>
        <p style="margin:20px 0;font-size:16px;">Инструменты разработчика отключены для безопасности сайта.</p>
        <p style="color:#8b93a1;font-size:14px;">Закройте DevTools (F12) для продолжения работы.</p>
        <p style="color:#c9524a;font-size:13px;margin-top:10px;">При повторной попытке открытия сайт зависнет!</p>
        <button id="devtools-close" style="background:#e8a33d;color:#171207;border:none;padding:12px 30px;border-radius:4px;font-weight:bold;cursor:pointer;margin-top:15px;font-size:16px;">Понял, закрываю</button>
      </div>
    `;
    document.body.appendChild(overlay);
    
    document.getElementById('devtools-close').addEventListener('click', function() {
      overlay.remove();
      warningShown = false;
      devToolsOpen = false;
    });
  }
  
  function detectDevTools() {
    const threshold = 160;
    const widthThreshold = window.outerWidth - window.innerWidth > threshold;
    const heightThreshold = window.outerHeight - window.innerHeight > threshold;
    
    if (widthThreshold || heightThreshold) {
      if (!devToolsOpen) {
        devToolsOpen = true;
        showWarning();
      } else {
        // Повторная попытка - зависаем
        document.body.innerHTML = `
          <div style="position:fixed;top:0;left:0;width:100%;height:100%;background:#12151b;display:flex;align-items:center;justify-content:center;color:#c9524a;font-family:Inter,sans-serif;z-index:99999;">
            <div style="text-align:center;">
              <h1 style="font-size:48px;">💀</h1>
              <h2 style="color:#c9524a;">САЙТ ЗАВИС</h2>
              <p style="color:#8b93a1;">Вы проигнорировали предупреждение.</p>
              <p style="color:#8b93a1;font-size:14px;">Закройте вкладку и откройте заново.</p>
            </div>
          </div>
        `;
        // Бесконечный цикл для нагрузки CPU
        while (true) {
          // Бесконечный цикл
        }
      }
    } else {
      devToolsOpen = false;
      const warning = document.getElementById('devtools-warning');
      if (warning) warning.remove();
    }
  }

  // Проверка через изменение размера
  let resizeTimer;
  window.addEventListener('resize', function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(detectDevTools, 100);
  });

  // Проверка через консоль (ловим открытие DevTools через console.log)
  setInterval(function() {
    const start = performance.now();
    console.log('%c', 'font-size: 999999px');
    const end = performance.now();
    if (end - start > 100) {
      if (!devToolsOpen) {
        devToolsOpen = true;
        showWarning();
      } else {
        // Повторная попытка
        document.body.innerHTML = `
          <div style="position:fixed;top:0;left:0;width:100%;height:100%;background:#12151b;display:flex;align-items:center;justify-content:center;color:#c9524a;font-family:Inter,sans-serif;z-index:99999;">
            <div style="text-align:center;">
              <h1 style="font-size:48px;">💀</h1>
              <h2 style="color:#c9524a;">САЙТ ЗАВИС</h2>
              <p style="color:#8b93a1;">Вы проигнорировали предупреждение.</p>
              <p style="color:#8b93a1;font-size:14px;">Закройте вкладку и откройте заново.</p>
            </div>
          </div>
        `;
        while (true) {}
      }
    }
  }, 3000);

  // Первоначальная проверка через секунду после загрузки
  setTimeout(detectDevTools, 1000);
})();

// Инициализация Firebase с вашим конфигом
try {
  const firebaseConfig = {
    apiKey: "AIzaSyAf11clM_4tMDIcBPWxgwGLBu328Prc3UQ",
    authDomain: "contersfoxfan.firebaseapp.com",
    projectId: "contersfoxfan",
    storageBucket: "contersfoxfan.firebasestorage.app",
    messagingSenderId: "236709736868",
    appId: "1:236709736868:web:b6f4dd38a73df7bdb3d131",
    measurementId: "G-2NVZVR2SVE"
  };
  firebase.initializeApp(firebaseConfig);
  const analytics = firebase.analytics();
  analytics.logEvent('page_view');
  console.log('Firebase инициализирован');
} catch(e) {
  console.warn('Firebase не загружен:', e.message);
}