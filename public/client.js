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

// Защита от F12
(function() {
  function detectDevTools() {
    const threshold = 160;
    const widthThreshold = window.outerWidth - window.innerWidth > threshold;
    const heightThreshold = window.outerHeight - window.innerHeight > threshold;
    if (widthThreshold || heightThreshold) {
      window.close();
      while (true) {}
    }
  }

  window.addEventListener('resize', detectDevTools);
  
  setInterval(function() {
    const start = performance.now();
    console.log('%c', 'font-size: 999999px');
    const end = performance.now();
    if (end - start > 100) {
      window.close();
      while (true) {}
    }
  }, 5000);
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