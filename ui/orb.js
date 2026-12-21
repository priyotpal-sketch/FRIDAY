// Layered projected strands of a gently deformed spherical mesh.
const field = document.querySelector('#orb'),
  ctx = field.getContext('2d');
let previous = -100,
  phase = 0;
const tau = 2 * Math.PI;
function draw(t) {
  requestAnimationFrame(draw);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (document.hidden || !field.clientWidth || t - previous < (reduce ? 1500 : 48)) return;
  previous = t;
  if (!reduce) phase = t * 0.00034;
  const now = phase,
    size = Math.min(900, Math.round(field.clientWidth * (devicePixelRatio || 1)));
  if (field.width !== size) {
    field.width = size;
    field.height = size;
  }
  const power = document.body.classList.contains('listening')
    ? 1.6
    : document.body.classList.contains('busy')
      ? 1.24
      : 1;
  const c = ctx;
  c.setTransform(size / 362, 0, 0, size / 362, size / 2, size / 2);
  c.clearRect(-181, -181, 362, 362);
  c.globalCompositeOperation = 'source-over';
  const bg = c.createRadialGradient(-12, 4, 6, 0, 0, 154);
  bg.addColorStop(0, 'rgba(65,46,180,.38)');
  bg.addColorStop(0.62, 'rgba(40,45,161,.29)');
  bg.addColorStop(0.77, 'rgba(67,49,151,.12)');
  bg.addColorStop(1, 'rgba(32,32,100,0)');
  c.fillStyle = bg;
  c.fillRect(-180, -180, 360, 360);
  c.globalCompositeOperation = 'lighter';
  const g = c.createLinearGradient(-107, -35, 105, 65);
  g.addColorStop(0, '#54cbff');
  g.addColorStop(0.26, '#4674ff');
  g.addColorStop(0.52, '#8864ff');
  g.addColorStop(0.8, '#c46bff');
  g.addColorStop(1, '#f08ad5');
  c.strokeStyle = g;
  c.fillStyle = g;
  const amp = 1.3 * Math.sin(now * 2) * power;
  for (let layer = 0; layer < 3; layer++) {
    const v = now * (layer === 1 ? -0.9 : 0.6) + layer * 1.8;
    for (let band = 0; band < 60; band++) {
      const f = band / 59,
        a = (f - 0.5) * 1.75;
      c.beginPath();
      for (let i = 0; i <= 168; i++) {
        const u = (tau * i) / 168,
          phi = u + 0.12 * Math.sin(v + u * 2 + a);
        const r = 101 + amp + 4 * Math.sin(3 * u + v + a) + 3 * Math.cos(v + 5 * u + a * 3);
        const x = r * Math.cos(phi);
        const y = r * Math.sin(phi);
        const twist =
          (0.68 + 0.23 * Math.sin(v)) * Math.sin(2 * phi + v * 0.65 + layer * 1.6) + a + layer * 0.55;
        const z = y * Math.sin(twist);
        const k = 1 + z / 810;
        const Y = y * Math.cos(twist) * k;
        const X = x * k;
        const turn = layer === 0 ? -0.27 : layer === 1 ? 0.56 : -0.84;
        const px = X * Math.cos(turn) - Y * Math.sin(turn),
          py = X * Math.sin(turn) + Y * Math.cos(turn);
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.globalAlpha = (0.032 + 0.062 * Math.pow(Math.abs(f - 0.5) * 2, 3)) * power;
      c.lineWidth = band % 10 === 0 ? 0.87 : 0.5;
      c.stroke();
    }
  }
  for (let band = 0; band < 40; band++) {
    const f = band / 39,
      offset = (f - 0.5) * 2;
    c.beginPath();
    for (let i = 0; i <= 124; i++) {
      const x = (2 * i) / 124 - 1,
        h = Math.sqrt(1 - x * x);
      const y =
        h *
        (Math.sin(x * 3.9 + now + 0.4 * offset) * 25 +
          Math.sin(x * 5.4 - now * 0.6) * 10 +
          offset * 23) *
        power;
      const xx = x * (101 + Math.sin(now * 1.4) * 3),
        yy = y - 11 * x;
      if (!i) c.moveTo(xx, yy);
      else c.lineTo(xx, yy);
    }
    c.lineWidth = 0.8;
    c.globalAlpha = 0.08 + 0.07 * Math.cos(f * tau);
    c.stroke();
  }
  for (let i = 0; i < 1100; i++) {
    const a = i * 2.39996 + now * 0.13,
      r = 99 + 3 * Math.sin(a * 5 + now) + 5 * Math.cos(a * 3 - now);
    const scale = 1 - ((i % 101) / 101) * 0.38 + 0.055 * Math.sin(a * 7 + now + i);
    const x = Math.cos(a) * r * scale,
      y = Math.sin(a) * r * scale;
    c.globalAlpha = (0.18 + 0.6 * Math.pow(Math.cos(i * 13 + now * 2), 4)) * power;
    c.fillRect(x, y, i % 11 === 0 ? 1.5 : 0.8, i % 11 === 0 ? 1.5 : 0.8);
  }
  c.globalAlpha = 1;
}
requestAnimationFrame(draw);
