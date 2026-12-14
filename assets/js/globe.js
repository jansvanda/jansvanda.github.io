/*!
 * Globe — Personal country list
 * Interaktivni 3D zemekoule (globe.gl + three.js) pro seznam navstivenych zemi.
 * Knihovny i mapa se tahnou az kdyz se sekce objevi na obrazovce.
 */
(function () {
  "use strict";

  var mount = document.getElementById("countries-globe");
  var dataEl = document.getElementById("visited-countries");
  var listEl = document.getElementById("countryList");
  var hintEl = document.getElementById("globeHint");
  if (!mount || !dataEl || !listEl) return;

  var entries = [];
  try {
    entries = JSON.parse(dataEl.textContent) || [];
  } catch (e) {
    return;
  }
  if (!entries.length) return;

  // ISO kod se v CMS muze ulozit i jako cislo (40 misto "040") — vzdy normalizujeme na 3 cislice.
  function normIso(v) {
    var s = v == null ? "" : String(v).trim();
    while (s.length < 3) s = "0" + s;
    return s;
  }

  // Klic polozky: pro cele zeme ISO, pro regiony (napr. kalifornie) "r-<region>".
  // Region ma vlastni geometrii, takže nesmí kolidovat s ISO mateřské země.
  function keyOf(c) {
    if (c && c.region) return "r-" + c.region;
    return normIso(c && c.iso);
  }

  var byKey = {};
  entries.forEach(function (c) {
    byKey[keyOf(c)] = c;
  });

  // three.js musi byt nacteny PRED globe.gl — jinak se trida glóbu extenduje na stub
  // a inicializace se tiše zastavi bez canvasu.
  var CDN = {
    three: "https://unpkg.com/three@0.160.0/build/three.min.js",
    array: "https://unpkg.com/d3-array@3.2.4/dist/d3-array.min.js",
    geo: "https://unpkg.com/d3-geo@3.1.1/dist/d3-geo.min.js",
    topo: "https://unpkg.com/topojson-client@3.1.0/dist/topojson-client.min.js",
    globe: "https://unpkg.com/globe.gl@2.33.0/dist/globe.gl.min.js",
    world: "https://unpkg.com/world-atlas@2.0.2/countries-50m.json"
  };
  // Knihovny jsou hostovany primo v repu — bez zavislosti na CDN.
  var LOCAL = {
    three: "three.min.js",
    array: "d3-array.min.js",
    geo: "d3-geo.min.js",
    topo: "topojson-client.min.js",
    globe: "globe.gl.min.js"
  };

  var reduced = false;
  try {
    reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) {}

  var globe = null;
  var featureByKey = {};
  var hoverIso = "";
  var focusIso = "";
  var revealed = false;
  var pal = {};

  /* ── nacitani ────────────────────────────────────────── */

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.async = false;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("Could not load " + src)); };
      document.head.appendChild(s);
    });
  }

  function loadJSON(url) {
    return fetch(url, { mode: "cors", credentials: "omit" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  // Nejdrive vlastni kopie knihovny, CDN je jen zaloha pro pripad, ze by neprosla.
  function loadLib(key) {
    var urls = [];
    var base = mount.getAttribute("data-libs");
    if (base) urls.push(base.replace(/\/$/, "") + "/" + LOCAL[key]);
    urls.push(CDN[key]);
    return urls.reduce(function (chain, url) {
      return chain.catch(function () { return loadScript(url); });
    }, Promise.reject());
  }

  // Mapa zemi je hostovana primo v repu; CDN je jen zaloha.
  function loadGeo() {
    var urls = [];
    var local = mount.getAttribute("data-geo");
    if (local) urls.push(local);
    urls.push(CDN.world);
    return urls.reduce(function (chain, url) {
      return chain.catch(function () { return loadJSON(url); });
    }, Promise.reject());
  }

  // Region (napr. kalifornie) ma vlastni geometrii — cele zeme se nevyhighlightuje.
  function loadRegions() {
    var list = entries.filter(function (c) { return c.region; });
    var base = mount.getAttribute("data-regions") || "";
    if (!list.length || !base) return Promise.resolve([]);
    return Promise.all(list.map(function (entry) {
      return loadJSON(base + entry.region + ".geojson").then(function (geo) {
        var feat = geo && geo.features && geo.features.length ? geo.features[0] : geo;
        if (!feat || !feat.geometry) return null;
        feat.__iso = keyOf(entry);
        feat.__visited = true;
        feat.__name = entry.name;
        feat.__note = entry.note || "";
        feat.__center = centerOf(feat);
        return feat;
      });
    }));
  }

  /* ── barvy ───────────────────────────────────────────── */

  function token(name, fallback) {
    var v = "";
    try {
      v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    } catch (e) {}
    return v || fallback;
  }

  function readPalette() {
    pal = {
      accent: token("--accent", "#ff4b1f"),
      sphere: token("--card-2", "#17171b"),
      land: token("--line-2", "#33333a"),
      edge: token("--line", "#232327"),
      fg: token("--fg", "#f3f1ec")
    };
  }

  function applyPalette() {
    if (!globe) return;
    globe.backgroundColor("rgba(0,0,0,0)");
    globe.atmosphereColor(pal.accent);
    globe.atmosphereAltitude(0.22);
    try {
      var mat = globe.globeMaterial();
      if (mat && mat.color && mat.color.set) mat.color.set(pal.sphere);
    } catch (e) {}
    globe.polygonCapColor(function (d) {
      return d.__visited ? pal.accent : pal.land;
    });
    globe.polygonAltitude(function (d) {
      return d.__visited ? 0.018 : 0.004;
    });
    globe.polygonSideColor(function (d) {
      return d.__visited ? pal.accent : pal.edge;
    });
    globe.polygonStrokeColor(function (d) {
      return d.__visited ? pal.accent : pal.edge;
    });
    globe.pointColor(function (d) {
      return d.__iso === (hoverIso || focusIso) ? pal.fg : pal.accent;
    });
    globe.pointRadius(function (d) {
      return d.__iso === (hoverIso || focusIso) ? 0.62 : 0.4;
    });
  }

  /* ── stred zeme (d3.geoCentroid) ─────────────────────── */

  function mainRing(geom) {
    var rings = [];
    if (!geom) return null;
    if (geom.type === "Polygon") rings = [geom.coordinates[0]];
    else if (geom.type === "MultiPolygon") {
      geom.coordinates.forEach(function (poly) {
        if (poly && poly[0]) rings.push(poly[0]);
      });
    }
    var best = null;
    var bestArea = -1;
    rings.forEach(function (ring) {
      var area = 0;
      try {
        area = d3.geoArea({ type: "Polygon", coordinates: [ring] });
      } catch (e) {
        area = 0;
      }
      if (area > bestArea) {
        bestArea = area;
        best = ring;
      }
    });
    return best;
  }

  function centerOf(feature) {
    var ring = mainRing(feature.geometry);
    if (!ring) return null;
    try {
      return d3.geoCentroid({ type: "Polygon", coordinates: [ring] });
    } catch (e) {
      return null;
    }
  }

  /* ── tooltip ─────────────────────────────────────────── */

  function tooltipHtml(d) {
    if (!d) return "";
    var name = d.__name || (d.properties && d.properties.name) || "";
    if (d.__visited) {
      return "<b>" + name + "</b><span>" + String(d.__note || "Visited").toUpperCase() + "</span>";
    }
    return "<b>" + name + "</b><span>NOT YET</span>";
  }

  /* ── stav ────────────────────────────────────────────── */

  function syncActive() {
    var iso = hoverIso || focusIso;
    var buttons = listEl.querySelectorAll(".flag");
    for (var i = 0; i < buttons.length; i++) {
      var on = iso !== "" && buttons[i].getAttribute("data-iso") === iso;
      buttons[i].classList.toggle("is-active", on);
    }
    if (globe) {
      globe.pointColor(function (d) {
        return d.__iso === iso ? pal.fg : pal.accent;
      });
      globe.pointRadius(function (d) {
        return d.__iso === iso ? 0.62 : 0.4;
      });
    }
  }

  function setHover(iso) {
    var next = iso || "";
    if (next === hoverIso) return;
    hoverIso = next;
    syncActive();
  }

  function setFocus(iso) {
    var next = iso || "";
    if (next === focusIso) return;
    focusIso = next;
    syncActive();
  }

  function flyTo(key) {
    var f = featureByKey[key];
    if (!f || !f.__center || !globe) return;
    setFocus(key);
    globe.pointOfView({ lat: f.__center[1], lng: f.__center[0], altitude: 1.9 }, 1200);
  }

  function sizeGlobe() {
    if (!globe) return;
    var w = Math.floor(mount.clientWidth || 0);
    if (w < 220) w = 320;
    globe.width(w).height(w);
  }

  function reveal() {
    if (revealed) return;
    revealed = true;
    mount.style.visibility = "";
  }

  /* ── stavba ──────────────────────────────────────────── */

  function build(topo, regionFeatures) {
    var features = topojson.feature(topo, topo.objects.countries).features;

    features.forEach(function (f) {
      var iso = normIso(f.id);
      var entry = byKey[iso];
      f.__iso = entry ? iso : "";
      f.__visited = !!entry;
      f.__name = entry ? entry.name : (f.properties && f.properties.name) || iso;
      f.__note = entry ? entry.note || "" : "";
      f.__center = centerOf(f);
      if (entry) featureByKey[iso] = f;
    });

    // Regiony (napr. kalifornie) pridame mezi polygony — prekryvaji svou zemi.
    regionFeatures.forEach(function (feat) {
      if (!feat) return;
      features.push(feat);
      featureByKey[feat.__iso] = feat;
    });

    var markers = [];
    entries.forEach(function (c) {
      var f = featureByKey[keyOf(c)];
      if (!f || !f.__center) return;
      markers.push({
        lat: f.__center[1],
        lng: f.__center[0],
        __iso: f.__iso,
        __name: f.__name,
        __note: f.__note,
        __visited: true
      });
    });

    readPalette();
    mount.style.visibility = "hidden";

    var size = Math.floor(mount.clientWidth || 0);
    if (size < 220) size = 320;

    // globe.gl se inicializuje az s prvnim argumentem — element musi prijit
    // jako posledni v retezci.
    globe = Globe()
      .width(size)
      .height(size)
      .backgroundColor("rgba(0,0,0,0)")
      .atmosphereColor(pal.accent)
      .atmosphereAltitude(0.22)
      .polygonCapColor(function (d) { return d.__visited ? pal.accent : pal.land; })
      .polygonAltitude(function (d) { return d.__visited ? 0.018 : 0.004; })
      .polygonSideColor(function (d) { return d.__visited ? pal.accent : pal.edge; })
      .polygonStrokeColor(function (d) { return d.__visited ? pal.accent : pal.edge; })
      .polygonLabel(tooltipHtml)
      .polygonsData(features)
      .pointsData(markers)
      .pointAltitude(0.012)
      .pointColor(function (d) { return d.__iso === (hoverIso || focusIso) ? pal.fg : pal.accent; })
      .pointRadius(function (d) { return d.__iso === (hoverIso || focusIso) ? 0.62 : 0.4; })
      .pointLabel(tooltipHtml)
      .onPolygonHover(function (d) { setHover(d ? d.__iso : ""); })
      .onPolygonClick(function (d) { if (d && d.__visited) flyTo(d.__iso); })
      .onPointHover(function (d) { setHover(d ? d.__iso : ""); })
      .onPointClick(function (d) { if (d) flyTo(d.__iso); })
      .onGlobeReady(function () {
        var c = globe.controls();
        if (c) {
          c.autoRotate = !reduced;
          c.autoRotateSpeed = 0.55;
        }
        applyPalette();
        sizeGlobe();
        reveal();
      })
      (mount);

    setTimeout(reveal, 2000);
    setTimeout(sizeGlobe, 600);
  }

  function boot() {
    loadLib("three")
      .then(function () { return loadLib("array"); })
      .then(function () { return loadLib("geo"); })
      .then(function () { return loadLib("topo"); })
      .then(function () { return loadLib("globe"); })
      .then(function () { return loadGeo(); })
      .then(function (topo) {
        return loadRegions().then(function (regions) {
          return { topo: topo, regions: regions };
        });
      })
      .then(function (both) { return build(both.topo, both.regions); })
      .catch(function (err) {
        reveal();
        if (window.console && console.warn) console.warn("[globe]", err);
        if (hintEl) hintEl.textContent = "3D view unavailable — the list below still works";
      });
  }

  /* ── seznam zemi <-> globus ──────────────────────────── */

  listEl.addEventListener("click", function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest(".flag") : null;
    if (!btn) return;
    var key = btn.getAttribute("data-iso");
    if (globe) flyTo(key);
    else setFocus(key);
  });

  listEl.addEventListener("mouseover", function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest(".flag") : null;
    if (btn) setHover(btn.getAttribute("data-iso"));
  });

  listEl.addEventListener("mouseleave", function () { setHover(""); });

  mount.addEventListener("mouseleave", function () { setHover(""); });

  var resizeTimer = null;
  window.addEventListener("resize", function () {
    if (!globe) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(sizeGlobe, 180);
  });

  /* ── tema ────────────────────────────────────────────── */

  if (window.MutationObserver) {
    new MutationObserver(function () {
      readPalette();
      applyPalette();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  /* ── start ───────────────────────────────────────────── */

  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (obs) {
      obs.forEach(function (o) {
        if (o.isIntersecting) {
          io.disconnect();
          boot();
        }
      });
    }, { rootMargin: "320px 0px" });
    io.observe(mount);
  } else {
    boot();
  }
})();
