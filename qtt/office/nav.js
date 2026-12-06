/* nav.js — ملاحة الموظفين داخل المكتب
   شبكة عوائق + A* + مشي سلس (تسارع/تباطؤ، انعطاف تدريجي، خطوة مرتبطة بالسرعة).
   لا يعتمد على أي مكتبة — قابل للاختبار في Node. */

export function createNav(opts = {}) {
  const CS = 0.25;
  const b = opts.bounds || { x0: -21, z0: -17, x1: 21, z1: 17 };
  const NX = Math.round((b.x1 - b.x0) / CS) + 1;
  const NZ = Math.round((b.z1 - b.z0) / CS) + 1;
  const blocked = new Uint8Array(NX * NZ);
  const T = opts.wallPad != null ? opts.wallPad : 0.24;   // نصف عرض الجسم

  const ixOf = x => Math.round((x - b.x0) / CS);
  const izOf = z => Math.round((z - b.z0) / CS);

  function fillRect(x0, z0, x1, z1) {
    const a = Math.max(0, Math.min(NX - 1, ixOf(Math.min(x0, x1))));
    const c = Math.max(0, Math.min(NX - 1, ixOf(Math.max(x0, x1))));
    const d = Math.max(0, Math.min(NZ - 1, izOf(Math.min(z0, z1))));
    const e = Math.max(0, Math.min(NZ - 1, izOf(Math.max(z0, z1))));
    for (let iz = d; iz <= e; iz++) for (let ix = a; ix <= c; ix++) blocked[iz * NX + ix] = 1;
  }

  /* جدران الغرف مع فتحة الباب الأمامية */
  (opts.rooms || []).forEach(r => {
    const hw = r.w / 2, hd = r.d / 2, dh = (r.door || 2.0) / 2;
    fillRect(r.x - hw - T, r.z - hd - T, r.x + hw + T, r.z - hd + T);   // خلفي
    fillRect(r.x - hw - T, r.z - hd - T, r.x - hw + T, r.z + hd + T);   // يسار
    fillRect(r.x + hw - T, r.z - hd - T, r.x + hw + T, r.z + hd + T);   // يمين
    fillRect(r.x - hw - T, r.z + hd - T, r.x - dh, r.z + hd + T);       // أمامي (يسار الفتحة)
    fillRect(r.x + dh, r.z + hd - T, r.x + hw + T, r.z + hd + T);       // أمامي (يمين الفتحة)
  });

  /* أثاث ثابت (مكاتب) */
  (opts.obstacles || []).forEach(o => fillRect(o.x - o.hw, o.z - o.hd, o.x + o.hw, o.z + o.hd));

  /* حدود المكتب */
  fillRect(b.x0 - 6, b.z0 - 6, b.x1 + 6, b.z0 + 0.05);
  fillRect(b.x0 - 6, b.z1 - 0.05, b.x1 + 6, b.z1 + 6);
  fillRect(b.x0 - 6, b.z0 - 6, b.x0 + 0.05, b.z1 + 6);
  fillRect(b.x1 - 0.05, b.z0 - 6, b.x1 + 6, b.z1 + 6);

  /* بُعد كل خلية عن أقرب عائق (بالبكسل) — لتشجيع المشي في وسط الممر */
  const dist = new Float32Array(NX * NZ);
  {
    const q = new Int32Array(NX * NZ);
    let qh = 0, qt = 0;
    for (let i = 0; i < NX * NZ; i++) {
      if (blocked[i]) { dist[i] = 0; q[qt++] = i; } else dist[i] = 99;
    }
    while (qh < qt) {
      const i = q[qh++], d = dist[i];
      if (d >= 6) continue;
      const ix = i % NX, iz = (i / NX) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = ix + (k === 0 ? 1 : k === 1 ? -1 : 0);
        const nz = iz + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nx < 0 || nz < 0 || nx >= NX || nz >= NZ) continue;
        const ni = nz * NX + nx;
        if (dist[ni] > d + 1) { dist[ni] = d + 1; q[qt++] = ni; }
      }
    }
  }

  const idx = (ix, iz) => iz * NX + ix;
  const free = (ix, iz) => ix >= 0 && iz >= 0 && ix < NX && iz < NZ && !blocked[idx(ix, iz)];
  const freeAt = (x, z) => free(ixOf(x), izOf(z));
  const cx = ix => b.x0 + ix * CS;
  const cz = iz => b.z0 + iz * CS;

  function nearest(ix, iz) {
    if (free(ix, iz)) return [ix, iz];
    for (let r = 1; r <= 16; r++) {
      let best = null, bd = Infinity;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const nx = ix + dx, nz = iz + dz;
        if (!free(nx, nz)) continue;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = [nx, nz]; }
      }
      if (best) return best;
    }
    return null;
  }

  /* خط نظر حرّ بين نقطتين — تتبّع شبكي كامل (لا يمر بين خلايا) */
  function los(x0, z0, x1, z1, clear) {
    let ix = ixOf(x0), iz = izOf(z0);
    const ex = ixOf(x1), ez = izOf(z1);
    if (!free(ix, iz) || !free(ex, ez)) return false;
    const u0 = (x0 - b.x0) / CS, v0 = (z0 - b.z0) / CS;
    const du = (x1 - x0) / CS, dv = (z1 - z0) / CS;
    const sx = Math.sign(du), sz = Math.sign(dv);
    let tMaxX = du ? ((sx > 0 ? ix + .5 : ix - .5) - u0) / du : Infinity;
    let tMaxZ = dv ? ((sz > 0 ? iz + .5 : iz - .5) - v0) / dv : Infinity;
    const tDX = du ? Math.abs(1 / du) : Infinity;
    const tDZ = dv ? Math.abs(1 / dv) : Infinity;
    let guard = 0;
    while ((ix !== ex || iz !== ez) && guard++ < 5000) {
      if (Math.abs(tMaxX - tMaxZ) < 1e-9) {
        if (!free(ix + sx, iz) || !free(ix, iz + sz)) return false;
        ix += sx; iz += sz;
        tMaxX += tDX; tMaxZ += tDZ;
      } else if (tMaxX < tMaxZ) {
        ix += sx; tMaxX += tDX;
      } else {
        iz += sz; tMaxZ += tDZ;
      }
      if (!free(ix, iz)) return false;
      /* هامش أمان: لا يلتصق بالجدران والأثاث */
      if (clear && (!free(ix + 1, iz) || !free(ix - 1, iz) || !free(ix, iz + 1) || !free(ix, iz - 1))) return false;
    }
    return guard < 5000;
  }

  /* كومة ثنائية بسيطة */
  function heapPush(h, node) {
    h.push(node);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p].f <= h[i].f) break;
      const t = h[p]; h[p] = h[i]; h[i] = t; i = p;
    }
  }
  function heapPop(h) {
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < h.length && h[l].f < h[m].f) m = l;
        if (r < h.length && h[r].f < h[m].f) m = r;
        if (m === i) break;
        const t = h[m]; h[m] = h[i]; h[i] = t; i = m;
      }
    }
    return top;
  }

  const gScore = new Float32Array(NX * NZ);
  const cameFrom = new Int32Array(NX * NZ);
  const seen = new Uint32Array(NX * NZ);
  const closed = new Uint32Array(NX * NZ);
  let stamp = 0;

  function astar(s, g) {
    stamp++;
    const open = [];
    const si = idx(s[0], s[1]);
    const gi = idx(g[0], g[1]);
    gScore[si] = 0; cameFrom[si] = -1; seen[si] = stamp;
    heapPush(open, { i: si, f: 0 });
    const h = (ix, iz) => {
      const dx = Math.abs(ix - g[0]), dz = Math.abs(iz - g[1]);
      return (dx + dz) + (Math.SQRT2 - 2) * Math.min(dx, dz);
    };
    while (open.length) {
      const cur = heapPop(open);
      if (closed[cur.i] === stamp) continue;
      closed[cur.i] = stamp;
      if (cur.i === gi) break;
      const ix = cur.i % NX, iz = (cur.i / NX) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = ix + dx, nz = iz + dz;
        if (!free(nx, nz)) continue;
        if (dx && dz && (!free(ix + dx, iz) || !free(ix, iz + dz))) continue;  // لا قطع للأركان
        const ni = idx(nx, nz);
        if (closed[ni] === stamp) continue;
        const step = (dx && dz) ? Math.SQRT2 : 1;
        /* تفضيل وسط الممر: عقوبة الاقتراب من الجدران */
        const clr = Math.min(5, dist[ni]);
        const pen = 0.45 * (5 - clr) / 5;
        const ng = gScore[cur.i] + step * (1 + pen);
        if (seen[ni] !== stamp || ng < gScore[ni]) {
          seen[ni] = stamp;
          gScore[ni] = ng;
          cameFrom[ni] = cur.i;
          heapPush(open, { i: ni, f: ng + h(nx, nz) });
        }
      }
    }
    if (seen[gi] !== stamp || closed[gi] !== stamp) return null;
    const out = [];
    let cur = gi;
    while (cur !== -1) { out.push([cur % NX, (cur / NX) | 0]); cur = cameFrom[cur]; }
    return out.reverse();
  }

  /* مسار من نقطة إلى نقطة — يمرّ من الأبواب والممرات */
  function path(sx, sz, gx, gz) {
    /* إن كانت نقطة الوصول داخل عائق، اقترب لأقرب نقطة حرّة */
    if (!freeAt(gx, gz)) {
      const gg = nearest(ixOf(gx), izOf(gz));
      if (gg) { gx = cx(gg[0]); gz = cz(gg[1]); }
    }
    if (los(sx, sz, gx, gz)) return [{ x: gx, z: gz }];
    const s = nearest(ixOf(sx), izOf(sz));
    const g = nearest(ixOf(gx), izOf(gz));
    if (!s || !g) return [{ x: gx, z: gz }];
    const cells = astar(s, g);
    if (!cells || !cells.length) return [{ x: gx, z: gz }];
    const pts = cells.map(([ix, iz]) => ({ x: cx(ix), z: cz(iz) }));
    pts[0] = { x: sx, z: sz };
    pts[pts.length - 1] = { x: gx, z: gz };
    /* تقويم المسار: أطول قطع مستقيمة ممكنة */
    const out = [];
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      while (j > i + 1 && !los(pts[i].x, pts[i].z, pts[j].x, pts[j].z)) j--;
      out.push(pts[j]);
      i = j;
    }
    return out;
  }

  return { path, freeAt, los, CS, NX, NZ, blocked };
}

/* ================= مشي سلس ================= */
export function createWalker(nav, opt = {}) {
  const w = {
    x: opt.x || 0, z: opt.z || 0,
    vx: 0, vz: 0,
    yaw: opt.yaw || 0,
    speed: opt.speed || (1.0 + Math.random() * 0.4),
    accel: opt.accel || 1.7,
    phase: opt.phase != null ? opt.phase : Math.random() * 6.28,
    gait: 0,
    path: [], goal: null, arrived: true,
  };

  w.goTo = (x, z, keep) => {
    if (keep && w.goal && Math.hypot(x - w.goal.x, z - w.goal.z) < 0.06 && w.path.length) return;
    w.goal = { x, z };
    const p = nav.path(w.x, w.z, x, z);
    w.path = p && p.length ? p : [{ x, z }];
    w.arrived = false;
  };

  w.stop = () => { w.path = []; w.goal = null; };

  w.step = (dt, mul = 1) => {
    dt = Math.min(Math.max(dt, 0), 0.05);
    let target = null;
    while (w.path.length) {
      const p = w.path[0];
      const d = Math.hypot(p.x - w.x, p.z - w.z);
      const rr = w.path.length > 1 ? 0.34 : 0.07;
      if (d <= rr) w.path.shift(); else { target = p; break; }
    }

    let dirx = 0, dirz = 0, want = 0;
    if (target) {
      const dx = target.x - w.x, dz = target.z - w.z, d = Math.hypot(dx, dz) || 1e-4;
      dirx = dx / d; dirz = dz / d;
      want = Math.min(1.65, w.speed * mul);
      /* تباطؤ طبيعي عند الوصول */
      const endD = w.goal ? Math.hypot(w.goal.x - w.x, w.goal.z - w.z) : d;
      if (endD < 1.1) want *= Math.max(0.12, endD / 1.1);
      /* تباطؤ عند الانعطاف الحاد */
      const sp0 = Math.hypot(w.vx, w.vz);
      if (sp0 > 0.06) {
        const dot = (w.vx * dirx + w.vz * dirz) / sp0;
        if (dot < 0.6) want *= Math.max(0.4, 0.55 + 0.45 * dot);
      }
      w.arrived = false;
    } else {
      w.arrived = true;
    }

    /* تسارع/تباطؤ تدريجي بحدّ بشري (~1.7 م/ث²) */
    const k = 1 - Math.exp(-w.accel * 2.4 * dt);
    let dvx = (dirx * want - w.vx) * k, dvz = (dirz * want - w.vz) * k;
    const dvMag = Math.hypot(dvx, dvz), dvMax = w.accel * dt;
    if (dvMag > dvMax) { dvx *= dvMax / dvMag; dvz *= dvMax / dvMag; }
    w.vx += dvx; w.vz += dvz;
    if (!target && Math.hypot(w.vx, w.vz) < 0.03) { w.vx = 0; w.vz = 0; }

    const nx = w.x + w.vx * dt, nz = w.z + w.vz * dt;
    if (nav.freeAt(nx, nz)) {
      w.x = nx; w.z = nz;
    } else if (nav.freeAt(nx, w.z)) {
      /* ينزلق بمحاذاة الحائط أفقيًا */
      w.x = nx; w.vz *= 0.35;
    } else if (nav.freeAt(w.x, nz)) {
      /* ينزلق بمحاذاة الحائط عموديًا */
      w.z = nz; w.vx *= 0.35;
    } else {
      w.vx *= 0.2; w.vz *= 0.2;
    }

    const sp = Math.hypot(w.vx, w.vz);
    /* اتجاه الجسم: من السرعة، وإلا من المسار */
    let yawWant = w.yaw;
    if (sp > 0.08) yawWant = Math.atan2(w.vx, w.vz);
    else if (target) yawWant = Math.atan2(dirx, dirz);
    let dy = ((yawWant - w.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    w.yaw += dy * (1 - Math.exp(-8 * dt));

    /* مشية مرتبطة بالسرعة الفعلية */
    const gt = Math.min(1, sp / Math.max(0.4, w.speed));
    w.gait += (gt - w.gait) * (1 - Math.exp(-10 * dt));
    w.phase += dt * sp * (Math.PI * 2 / 1.45);   // طول الخطوة ~1.45م
    if (w.phase > 1e6) w.phase = 0;

    return { x: w.x, z: w.z, yaw: w.yaw, speed: sp, gait: w.gait, arrived: w.arrived && !w.path.length };
  };

  return w;
}
