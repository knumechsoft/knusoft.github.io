/* KNU Soft Robotics Lab: photo strip buttons + the soft-beam figure in the hero. */

(function photoStrip() {
  var strip = document.querySelector('[data-strip]');
  var prev = document.querySelector('[data-strip-prev]');
  var next = document.querySelector('[data-strip-next]');
  if (!strip || !prev || !next) return;

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var ticking = false;

  function update() {
    ticking = false;
    var max = strip.scrollWidth - strip.clientWidth - 2;
    prev.setAttribute('aria-disabled', strip.scrollLeft <= 2 ? 'true' : 'false');
    next.setAttribute('aria-disabled', strip.scrollLeft >= max ? 'true' : 'false');
  }

  function step(dir) {
    var item = strip.querySelector('li');
    var gap = parseFloat(getComputedStyle(strip).columnGap) || 16;
    var amount = item ? item.getBoundingClientRect().width + gap : strip.clientWidth * 0.8;
    strip.scrollBy({ left: dir * amount, behavior: reduce.matches ? 'auto' : 'smooth' });
  }

  prev.addEventListener('click', function () { step(-1); });
  next.addEventListener('click', function () { step(1); });
  strip.addEventListener('scroll', function () {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  }, { passive: true });
  window.addEventListener('resize', update);
  window.addEventListener('load', update);
  update();
})();

/* A link to one news item (the Latest News list on the first screen, or a shared address
   ending in #news-...) opens that item so its text and photos show on arrival. */
(function newsLinks() {
  function reveal(hash) {
    var id = '';
    try { id = decodeURIComponent(String(hash || '').replace(/^#/, '')); } catch (e) { return; }
    if (id.indexOf('news-') !== 0) return;
    var item = document.getElementById(id);
    var details = item && item.querySelector('details');
    if (details) details.open = true;
  }

  document.addEventListener('click', function (ev) {
    var link = ev.target.closest ? ev.target.closest('a[href^="#news-"]') : null;
    if (link) reveal(link.getAttribute('href'));
  });
  window.addEventListener('hashchange', function () { reveal(location.hash); });
  reveal(location.hash);
})();

/* A cantilevered soft beam drawn as a finite-element mesh.
   The beam bends with constant curvature toward the pointer; each element is
   colored by its bending strain, eps = -kappa * y (blue: compression, red: tension). */
(function softBeam() {
  var canvas = document.querySelector('[data-beam]');
  if (!canvas || !canvas.getContext) return;

  var ctx = canvas.getContext('2d');
  var host = canvas.closest('[data-beam-host]') || canvas;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var dark = window.matchMedia('(prefers-color-scheme: dark)');

  var NX = 28;          // elements along the length
  var NY = 4;           // elements across the thickness
  var MAX = 1.6;        // largest total bend angle kappa * L, in radians
  var REST = -0.85;     // resting pose: bent upward (negative angles bend up)
  var CLAMP_Y = 0.66;   // the clamp sits this far down the canvas, leaving most room above

  var W = 0, H = 0, L = 0, T = 0, bx = 0, by = 0;
  var limitUp = MAX;    // largest upward bend that still fits above the clamp
  var limitDown = MAX;  // largest downward bend that still fits below it
  var rest = REST;
  var hovering = false;
  var rect = null;
  var theta = REST, target = REST, vel = 0, last = 0, raf = 0;
  var col = null;

  function triplet(name) {
    return getComputedStyle(canvas).getPropertyValue(name).trim().split(/\s+/).map(Number);
  }

  function readColors() {
    col = {
      neutral: triplet('--strain-neutral'),
      cool: triplet('--strain-cool'),
      warm: triplet('--strain-warm'),
      mesh: triplet('--mesh').join(',')
    };
  }

  function mix(a, b, t) {
    return 'rgb(' +
      Math.round(a[0] + (b[0] - a[0]) * t) + ',' +
      Math.round(a[1] + (b[1] - a[1]) * t) + ',' +
      Math.round(a[2] + (b[2] - a[2]) * t) + ')';
  }

  // s: arc length along the axis, y: offset across the thickness (+y is the lower face)
  function point(s, y, th) {
    var a = th * s / L;
    var cx, cy;
    if (Math.abs(th) < 1e-4) {
      cx = s;
      cy = 0;
    } else {
      var R = L / th;
      cx = R * Math.sin(a);
      cy = R * (1 - Math.cos(a));
    }
    return [bx + cx - Math.sin(a) * y, by + cy + Math.cos(a) * y];
  }

  function draw() {
    if (!W) return;
    ctx.clearRect(0, 0, W, H);

    // undeformed reference configuration
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(' + col.mesh + ',0.3)';
    ctx.strokeRect(bx, by - T / 2, L, T);
    ctx.restore();

    // elements, colored by bending strain at the element center
    var epsMax = (MAX / L) * T * (0.5 - 0.5 / NY);
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(' + col.mesh + ',0.34)';
    for (var i = 0; i < NX; i++) {
      var s0 = L * i / NX;
      var s1 = L * (i + 1) / NX;
      for (var j = 0; j < NY; j++) {
        var y0 = T * (j / NY - 0.5);
        var y1 = T * ((j + 1) / NY - 0.5);
        var eps = -(theta / L) * (y0 + y1) / 2;
        var e = Math.max(-1, Math.min(1, eps / epsMax));
        var p0 = point(s0, y0, theta);
        var p1 = point(s1, y0, theta);
        var p2 = point(s1, y1, theta);
        var p3 = point(s0, y1, theta);
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.lineTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.lineTo(p3[0], p3[1]);
        ctx.closePath();
        ctx.fillStyle = e < 0 ? mix(col.neutral, col.cool, -e) : mix(col.neutral, col.warm, e);
        ctx.fill();
        ctx.stroke();
      }
    }

    // outline
    ctx.beginPath();
    var k, p;
    for (k = 0; k <= NX; k++) {
      p = point(L * k / NX, -T / 2, theta);
      if (k) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
    }
    for (k = NX; k >= 0; k--) {
      p = point(L * k / NX, T / 2, theta);
      ctx.lineTo(p[0], p[1]);
    }
    ctx.closePath();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(' + col.mesh + ',0.9)';
    ctx.stroke();

    // fixed support, drawn the way a statics textbook draws a clamped end
    var top = by - T * 1.3;
    var bottom = by + T * 1.3;
    ctx.beginPath();
    ctx.moveTo(bx, top);
    ctx.lineTo(bx, bottom);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgb(' + col.mesh + ')';
    ctx.stroke();
    ctx.beginPath();
    for (var y = top + 3; y <= bottom; y += 9) {
      ctx.moveTo(bx, y);
      ctx.lineTo(bx - 10, y + 9);
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(' + col.mesh + ',0.65)';
    ctx.stroke();
  }

  // largest bend angle whose tip excursion stays within `room` pixels of the clamp
  function fit(room) {
    var a = MAX;
    while (a > 0.2 &&
        (L / a) * (1 - Math.cos(a)) + (T / 2) * Math.abs(Math.cos(a)) > room - 4) {
      a -= 0.05;
    }
    return a;
  }

  function resize() {
    rect = canvas.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = rect.width;
    H = rect.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    L = W * 0.62;
    T = W * 0.09;
    bx = W * 0.15;
    by = H * CLAMP_Y;

    // Keep the tip inside the canvas in both directions.
    limitUp = fit(by);
    limitDown = fit(H - by);
    rest = -Math.min(-REST, limitUp);
    if (hovering) {
      target = Math.max(-limitUp, Math.min(limitDown, target));
    } else {
      target = rest;
    }
    if (!raf) theta = target;
    draw();
  }

  // critically damped spring toward the target bend angle; stops once settled
  function tick(now) {
    var dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    var stiffness = 140;
    var damping = 2 * Math.sqrt(stiffness);
    vel += (stiffness * (target - theta) - damping * vel) * dt;
    theta += vel * dt;
    if (Math.abs(target - theta) > 0.0008 || Math.abs(vel) > 0.0008) {
      draw();
      raf = requestAnimationFrame(tick);
    } else {
      theta = target;
      vel = 0;
      raf = 0;
      draw();
    }
  }

  function aim(angle) {
    if (reduce.matches) return;
    target = Math.max(-limitUp, Math.min(limitDown, angle));
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }

  host.addEventListener('pointerenter', function () {
    rect = canvas.getBoundingClientRect();
  });
  host.addEventListener('pointermove', function (ev) {
    if (!rect) rect = canvas.getBoundingClientRect();
    hovering = true;
    var dx = ev.clientX - rect.left - bx;
    var dy = ev.clientY - rect.top - by;
    // an arc from the clamp that passes through a point at chord angle phi turns by 2 * phi
    aim(2 * Math.atan2(dy, Math.max(dx, L * 0.15)));
  });
  function release() {
    hovering = false;
    aim(rest);
  }
  host.addEventListener('pointerleave', release);
  host.addEventListener('pointercancel', release);
  window.addEventListener('scroll', function () { rect = null; }, { passive: true });

  function onScheme() {
    readColors();
    draw();
  }
  if (dark.addEventListener) dark.addEventListener('change', onScheme);

  readColors();
  if ('ResizeObserver' in window) {
    new ResizeObserver(resize).observe(canvas);
  } else {
    window.addEventListener('resize', resize);
  }
  resize();
})();
