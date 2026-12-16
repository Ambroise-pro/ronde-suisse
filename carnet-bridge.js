(function () {
  if (window.Carnet) return;
  var counter = 0, pending = {}, embedded = window.parent !== window;
  function call(method, params) {
    return new Promise(function (resolve, reject) {
      if (!embedded) { reject(new Error('Application ouverte hors du carnet.')); return; }
      var id = ++counter;
      var timer = setTimeout(function () { delete pending[id]; reject(new Error('Le carnet ne répond pas.')); }, 15000);
      pending[id] = {resolve: resolve, reject: reject, timer: timer};
      parent.postMessage({carnetApp: 1, id: id, method: method, params: params}, '*');
    });
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== parent || !data || !data.carnetReply) return;
    var waiting = pending[data.id];
    if (!waiting) return;
    clearTimeout(waiting.timer); delete pending[data.id];
    if (data.error) waiting.reject(new Error(data.error)); else waiting.resolve(data.result);
  });
  window.Carnet = {
    embedded: embedded,
    context: function () { return call('context'); },
    saveSession: function (session) { return call('saveSession', session); },
    storage: {get: function () { return call('storageGet'); }, set: function (value) { return call('storageSet', value); }},
    toast: function (message) { return call('toast', String(message)); },
    imageToDataUrl: function (file, max, quality) {
      max = max || 1280; quality = quality || 0.72;
      return new Promise(function (resolve, reject) {
        var isUrl = typeof file === 'string', url = isUrl ? file : URL.createObjectURL(file), img = new Image();
        img.onload = function () {
          var k = Math.min(1, max / Math.max(img.width, img.height, 1)), c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          if (!isUrl) URL.revokeObjectURL(url);
          resolve(c.toDataURL('image/jpeg', quality));
        };
        img.onerror = function () { if (!isUrl) URL.revokeObjectURL(url); reject(new Error('Image illisible.')); };
        img.src = url;
      });
    },
    close: function () { return call('close'); }
  };
})();
