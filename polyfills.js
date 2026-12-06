'use strict';

(function () {
  if (typeof globalThis === 'undefined') {
    Object.defineProperty(window, 'globalThis', {
      value: window,
      writable: true,
      configurable: true
    });
  }
  if (!Object.hasOwn) {
    Object.hasOwn = function (obj, prop) {
      return Object.prototype.hasOwnProperty.call(obj, prop);
    };
  }
  if (!Object.fromEntries) {
    Object.fromEntries = function (entries) {
      var res = {};
      if (!entries) return res;
      for (var i = 0; i < entries.length; i++) {
        res[entries[i][0]] = entries[i][1];
      }
      return res;
    };
  }
  if (!Array.prototype.flat) {
    Object.defineProperty(Array.prototype, 'flat', {
      configurable: true,
      writable: true,
      value: function (depth) {
        var d = depth === undefined ? 1 : Number(depth);
        var out = [];
        for (var i = 0; i < this.length; i++) {
          if (d > 0 && Array.isArray(this[i])) {
            out = out.concat(this[i].flat(d - 1));
          } else if (i in this) {
            out.push(this[i]);
          }
        }
        return out;
      }
    });
  }
  if (!Array.prototype.flatMap) {
    Object.defineProperty(Array.prototype, 'flatMap', {
      configurable: true,
      writable: true,
      value: function (cb, thisArg) {
        return this.map(cb, thisArg).flat(1);
      }
    });
  }
  if (typeof queueMicrotask !== 'function') {
    window.queueMicrotask = function (fn) {
      Promise.resolve().then(fn);
    };
  }
})();
