/* =========================================================
   Jan Svanda — site motion
   1. Theme (light / dark)      5. Carousel + filters
   2. WebGL light field         6. Cursor + magnetic
   3. Scroll engine             7. Counters + tilt
   4. Reveals + logo animation  8. Utilities
   ========================================================= */
(function () {
  "use strict";

  var doc = document;
  var root = doc.documentElement;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var finePointer = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  function $(sel, ctx) { return (ctx || doc).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* ── 1. Theme ─────────────────────────────────────────── */
  var themeState = { current: root.getAttribute("data-theme") || "dark", target: 0, value: 0 };

  function applyTheme(name) {
    themeState.current = name;
    root.setAttribute("data-theme", name);
    try { localStorage.setItem("theme", name); } catch (e) {}
    var label = doc.getElementById("themeLabel");
    if (label) label.textContent = name === "dark" ? "Dark" : "Light";
    var btn = doc.getElementById("themeToggle");
    if (btn) btn.setAttribute("aria-pressed", name === "light" ? "true" : "false");
    themeState.target = name === "light" ? 1 : 0;
  }

  var toggle = doc.getElementById("themeToggle");
  if (toggle) {
    toggle.addEventListener("click", function () {
      applyTheme(themeState.current === "dark" ? "light" : "dark");
    });
  }
  applyTheme(themeState.current);

  /* ── 2. WebGL light field ─────────────────────────────── */
  var canvas = doc.getElementById("bg");
  var stage = $(".bg-stage");
  var gl = null, program = null, uTime = null, uRes = null, uMouse = null, uScroll = null, uTheme = null;
  var mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  var scale = 0.55, frame = 0, lastT = 0, avg = 16, running = false;

  var VERT = "attribute vec2 aPos; void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }";
  var FRAG = [
    "precision highp float;",
    "uniform vec2 u_res; uniform float u_time; uniform vec2 u_mouse; uniform float u_scroll; uniform float u_theme;",
    "float hash(vec3 p){ p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }",
    "float noise(vec3 x){",
    "  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);",
    "  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),",
    "             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);",
    "}",
    "float fbm(vec3 p){ float s = 0.0, a = 0.55; for(int i = 0; i < 3; i++){ s += a * noise(p); p *= 2.07; a *= 0.5; } return s; }",
    "void main(){",
    "  vec2 uv = (gl_FragCoord.xy * 2.0 - u_res) / u_res.y;",
    "  float t = u_time * 0.045 + u_scroll * 0.0016;",
    "  vec3 p = vec3(uv * 0.85, t);",
    "  float n = fbm(p + fbm(p * 1.3 + vec3(1.7, 9.2, 0.3)) * 0.7);",
    "  float m = fbm(p * 1.9 - vec3(0.0, t * 1.4, 0.0));",
    "  vec2 lA = vec2(sin(t * 2.1) * 0.55, cos(t * 1.4) * 0.32) + vec2(u_scroll * 0.0004, 0.0);",
    "  vec2 lB = u_mouse * vec2(0.62, 0.42) + vec2(0.30 * sin(t * 0.9), 0.18 * cos(t * 0.7));",
    "  float dA = length(uv - lA), dB = length(uv - lB);",
    "  float gA = exp(-dA * dA * 1.9), gB = exp(-dB * dB * 1.45);",
    "  vec3 base = mix(vec3(0.039,0.039,0.043), vec3(0.957,0.945,0.917), u_theme);",
    "  vec3 cA = mix(vec3(1.0,0.294,0.122), vec3(0.90,0.30,0.12), u_theme);",
    "  vec3 cB = mix(vec3(0.30,0.607,1.0), vec3(0.42,0.55,0.95), u_theme);",
    "  float veil = smoothstep(0.16, 0.92, n * 0.75 + m * 0.45);",
    "  vec3 add = cA * gA * (0.24 + veil * 0.95) + cB * gB * (0.16 + veil * 0.70);",
    "  vec3 tint = mix(vec3(1.0), (cA * 0.55 + cB * 0.40), clamp((gA * 0.60 + gB * 0.45) * veil, 0.0, 1.0));",
    "  vec3 col = mix(base + add, base * tint, u_theme);",
    "  float vig = 1.0 - 0.40 * dot(uv, uv);",
    "  col *= vig;",
    "  float g = fract(sin(dot(gl_FragCoord.xy + u_time, vec2(12.9898, 78.233))) * 43758.5453);",
    "  col += (g - 0.5) * 0.026;",
    "  gl_FragColor = vec4(col, 1.0);",
    "}"
  ].join("\n");

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn("shader:", gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }

  function initGL() {
    if (!canvas) return false;
    try { gl = canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, powerPreference: "high-performance" }); }
    catch (e) { gl = null; }
    if (!gl) return false;
    var vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    uTime = gl.getUniformLocation(program, "u_time");
    uRes = gl.getUniformLocation(program, "u_res");
    uMouse = gl.getUniformLocation(program, "u_mouse");
    uScroll = gl.getUniformLocation(program, "u_scroll");
    uTheme = gl.getUniformLocation(program, "u_theme");
    resizeGL();
    return true;
  }

  function resizeGL() {
    if (!gl) return;
    var w = Math.max(1, Math.floor(window.innerWidth * scale));
    var h = Math.max(1, Math.floor(window.innerHeight * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  function draw(t) {
    if (!gl) return;
    mouse.x = lerp(mouse.x, mouse.tx, 0.06);
    mouse.y = lerp(mouse.y, mouse.ty, 0.06);
    themeState.value = lerp(themeState.value, themeState.target, 0.045);
    gl.uniform1f(uTime, t * 0.001);
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform2f(uMouse, mouse.x, mouse.y);
    gl.uniform1f(uScroll, window.scrollY);
    gl.uniform1f(uTheme, themeState.value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function loop(now) {
    if (!running) return;
    var dt = now - lastT; lastT = now;
    if (dt > 0) avg = avg * 0.9 + dt * 0.1;
    if (avg > 30 && scale > 0.34) { scale = Math.max(0.34, scale * 0.88); resizeGL(); }
    draw(now);
    frame = requestAnimationFrame(loop);
  }

  if (canvas && initGL()) {
    if (stage) stage.classList.add("is-ready");
    running = true;
    lastT = performance.now();
    frame = requestAnimationFrame(loop);
    if (reduced) { running = false; draw(performance.now()); }
    doc.addEventListener("visibilitychange", function () {
      if (doc.hidden) { running = false; cancelAnimationFrame(frame); }
      else if (!reduced) { running = true; lastT = performance.now(); frame = requestAnimationFrame(loop); }
    });
    window.addEventListener("resize", function () { resizeGL(); });
    window.addEventListener("mousemove", function (e) {
      mouse.tx = (e.clientX / window.innerWidth) * 2 - 1;
      mouse.ty = -((e.clientY / window.innerHeight) * 2 - 1);
    }, { passive: true });
  }

  /* ── 3. Scroll engine ─────────────────────────────────── */
  var nav = doc.getElementById("nav");
  var progressBar = doc.getElementById("progressBar");
  var mark = $(".nav .brand-mark");
  var brandWord = $(".brand-word");
  var lastScroll = window.scrollY, velocity = 0, ticking = false;

  function onScroll() {
    var y = window.scrollY;
    var max = Math.max(1, doc.body.scrollHeight - window.innerHeight);
    if (progressBar) progressBar.style.width = (y / max) * 100 + "%";
    if (nav) nav.classList.toggle("is-stuck", y > 40);

    if (mark) {
      var p = clamp(y / (window.innerHeight * 0.85), 0, 1);
      mark.style.setProperty("--spin", (y * 0.09) + "deg");
      mark.style.setProperty("--mark-scale", (1 - p * 0.14).toFixed(3));
    }
    if (brandWord) brandWord.style.letterSpacing = (0.12 + clamp(y / (window.innerHeight * 1.2), 0, 1) * 0.07).toFixed(3) + "em";

    velocity = y - lastScroll;
    lastScroll = y;
    if (!ticking) { ticking = true; requestAnimationFrame(applyVelocity); }
  }

  function applyVelocity() {
    ticking = false;
    var v = clamp(velocity * 0.12, -14, 14);
    var chars = $$(".brand-word .split-char");
    for (var i = 0; i < chars.length; i++) {
      chars[i].style.transform = "translateY(" + (v * (i % 2 ? -1 : 1) * 0.5).toFixed(2) + "px)";
    }
    setTimeout(function () {
      for (var i = 0; i < chars.length; i++) chars[i].style.transform = "";
    }, 180);
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ── 4. Reveals + text split ──────────────────────────── */
  function splitText(el) {
    var text = el.textContent;
    el.textContent = "";
    var frag = doc.createDocumentFragment();
    for (var i = 0; i < text.length; i++) {
      var s = doc.createElement("span");
      s.className = "split-char";
      s.textContent = text[i] === " " ? "\u00a0" : text[i];
      s.style.setProperty("--d", (i * 0.035).toFixed(3) + "s");
      frag.appendChild(s);
    }
    el.appendChild(frag);
  }

  $$("[data-split]").forEach(splitText);

  var revealObserver = null;
  if ("IntersectionObserver" in window) {
    revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-in");
          revealObserver.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    $$(".reveal").forEach(function (el) { revealObserver.observe(el); });
  } else {
    $$(".reveal").forEach(function (el) { el.classList.add("is-in"); });
  }

  $$(".hero-name").forEach(function (el) { el.classList.add("is-in"); });

  /* ── 5. Carousel, views, filters ──────────────────────── */
  $$("[data-carousel]").forEach(function (car) {
    var toggle = $("[data-view-toggle]", car);
    var targetId = toggle && toggle.getAttribute("data-view-toggle");
    var track = targetId ? doc.getElementById(targetId) : $(".carousel", car) || $(".jr-grid", car);
    var prev = $("[data-car-prev]", car), next = $("[data-car-next]", car);
    function step() { return track ? track.clientWidth * 0.72 : 300; }
    if (prev) prev.addEventListener("click", function () { track.scrollBy({ left: -step(), behavior: "smooth" }); });
    if (next) next.addEventListener("click", function () { track.scrollBy({ left: step(), behavior: "smooth" }); });

    if (track && track.classList.contains("carousel")) {
      var down = false, startX = 0, startScroll = 0, moved = false;
      track.addEventListener("pointerdown", function (e) {
        down = true; moved = false; startX = e.clientX; startScroll = track.scrollLeft;
        track.classList.add("is-dragging");
      });
      window.addEventListener("pointermove", function (e) {
        if (!down) return;
        var dx = e.clientX - startX;
        if (Math.abs(dx) > 4) moved = true;
        track.scrollLeft = startScroll - dx;
      });
      window.addEventListener("pointerup", function () {
        if (!down) return;
        down = false;
        track.classList.remove("is-dragging");
      });
      track.addEventListener("click", function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); } }, true);
    }
  });

  $$("[data-view-toggle]").forEach(function (group) {
    var target = doc.getElementById(group.getAttribute("data-view-toggle"));
    if (!target) return;
    $$("button", group).forEach(function (btn) {
      btn.addEventListener("click", function () {
        $$("button", group).forEach(function (b) { b.classList.remove("is-on"); });
        btn.classList.add("is-on");
        target.classList.toggle("jr-grid", btn.getAttribute("data-view") === "grid");
        target.classList.toggle("carousel", btn.getAttribute("data-view") === "carousel");
      });
    });
  });

  $$("[data-filter-group]").forEach(function (group) {
    var target = doc.getElementById(group.getAttribute("data-filter-group"));
    if (!target) return;
    var cards = $$("[data-tags]", target);
    $$("button", group).forEach(function (btn) {
      btn.addEventListener("click", function () {
        $$("button", group).forEach(function (b) { b.classList.remove("is-on"); });
        btn.classList.add("is-on");
        var key = btn.getAttribute("data-filter");
        cards.forEach(function (card) {
          var tags = (card.getAttribute("data-tags") || "").split(" ");
          var show = key === "all" || tags.indexOf(key) !== -1;
          card.classList.toggle("is-hidden", !show);
        });
      });
    });
  });

  /* ── 6. Cursor + magnetic buttons ─────────────────────── */
  if (finePointer) {
    var cursor = doc.getElementById("cursor");
    if (cursor) {
      var cx = 0, cy = 0, tx = 0, ty = 0, cTicking = false;
      window.addEventListener("mousemove", function (e) {
        tx = e.clientX; ty = e.clientY;
        cursor.classList.add("is-active");
        if (!cTicking) { cTicking = true; requestAnimationFrame(loopCursor); }
      }, { passive: true });
      function loopCursor() {
        cTicking = false;
        cx = lerp(cx, tx, 0.22); cy = lerp(cy, ty, 0.22);
        cursor.style.transform = "translate3d(" + cx.toFixed(1) + "px," + cy.toFixed(1) + "px,0)";
        if (Math.abs(cx - tx) > 0.4 || Math.abs(cy - ty) > 0.4) {
          cTicking = true; requestAnimationFrame(loopCursor);
        }
      }
      doc.addEventListener("mouseover", function (e) {
        var t = e.target.closest && e.target.closest("a, button, .jr-card, .project, .thought");
        cursor.classList.toggle("is-hover", !!t);
      });
    }

    if (!reduced) {
      $$(".btn, .nav-cta, .project-link").forEach(function (btn) {
        btn.addEventListener("mousemove", function (e) {
          var r = btn.getBoundingClientRect();
          var x = (e.clientX - r.left - r.width / 2) * 0.18;
          var y = (e.clientY - r.top - r.height / 2) * 0.22;
          btn.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
        });
        btn.addEventListener("mouseleave", function () { btn.style.transform = ""; });
      });

      $$(".project").forEach(function (card) {
        card.addEventListener("mousemove", function (e) {
          var r = card.getBoundingClientRect();
          var px = (e.clientX - r.left) / r.width - 0.5;
          var py = (e.clientY - r.top) / r.height - 0.5;
          card.style.transform = "perspective(900px) rotateY(" + (px * 7).toFixed(2) + "deg) rotateX(" + (-py * 6).toFixed(2) + "deg) translateY(-6px)";
        });
        card.addEventListener("mouseleave", function () { card.style.transform = ""; });
      });
    }
  }

  /* ── 7. Counters ──────────────────────────────────────── */
  var counters = $$(".js-count");
  if (counters.length && "IntersectionObserver" in window) {
    var cObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        var target = parseInt(el.getAttribute("data-count"), 10) || 0;
        var start = performance.now(), dur = 1400;
        function tick(now) {
          var p = clamp((now - start) / dur, 0, 1);
          var eased = 1 - Math.pow(1 - p, 3);
          el.textContent = Math.round(target * eased);
          if (p < 1) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
        cObs.unobserve(el);
      });
    }, { threshold: 0.4 });
    counters.forEach(function (c) { cObs.observe(c); });
  }

  /* ── 8. Mobile menu + misc ────────────────────────────── */
  var burger = doc.getElementById("navBurger");
  var mobileMenu = doc.getElementById("mobileMenu");
  if (burger && mobileMenu) {
    burger.addEventListener("click", function () {
      var open = burger.classList.toggle("is-open");
      burger.setAttribute("aria-expanded", open ? "true" : "false");
      mobileMenu.classList.toggle("is-open", open);
      mobileMenu.hidden = !open;
    });
    $$("a", mobileMenu).forEach(function (a) {
      a.addEventListener("click", function () {
        burger.classList.remove("is-open");
        mobileMenu.classList.remove("is-open");
        mobileMenu.hidden = true;
      });
    });
  }

  if (finePointer && !reduced) {
    var heroName = $(".hero-name");
    if (heroName) {
      var hchars = $$(".split-char", heroName);
      heroName.addEventListener("mousemove", function (e) {
        var r = heroName.getBoundingClientRect();
        var mx = (e.clientX - r.left) / r.width - 0.5;
        for (var i = 0; i < hchars.length; i++) {
          var d = (i / hchars.length) - 0.5;
          hchars[i].style.transform = "translate(" + (mx * 26 * (1 - Math.abs(d) * 1.2)).toFixed(1) + "px,0)";
        }
      });
      heroName.addEventListener("mouseleave", function () {
        for (var i = 0; i < hchars.length; i++) hchars[i].style.transform = "";
      });
    }
  }

  $$(".jr-grid, .thought-grid, .project-grid, .stack-grid, .flags").forEach(function (grid) {
    Array.prototype.forEach.call(grid.children, function (child, i) {
      child.classList.add("reveal");
      child.style.setProperty("--d", (i % 12) * 0.06 + "s");
      if (revealObserver) revealObserver.observe(child);
      else child.classList.add("is-in");
    });
  });
})();
