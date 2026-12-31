'use strict';
const $ = (s) => document.querySelector(s);
const tau = Math.PI * 2;
let c;
function surface(selector, w = 680, h = 560, scale = 3) {
  const node = typeof selector === 'string' ? $(selector) : selector;
  node.width = Math.round(w * scale);
  node.height = Math.round(h * scale);
  c = node.getContext('2d');
  c.scale(scale, scale);
  c.lineCap = 'round';
  c.lineJoin = 'round';
}
function place(x, y, scale, angle, paint) {
  c.save();
  c.translate(x, y);
  c.rotate((angle * Math.PI) / 180);
  c.scale(scale, scale);
  paint();
  c.restore();
}
function gradient(g, colors) {
  colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col));
  return g;
}
const vertical = (y, h, ...colors) => gradient(c.createLinearGradient(0, y, 0, y + h), colors);
const radial = (x, y, r, ...colors) => gradient(c.createRadialGradient(x, y, 0, x, y, r), colors);
function shape(path, fill, edge, width = 1) {
  if (fill) {
    c.fillStyle = fill;
    c.fill(path);
  }
  if (edge) {
    c.lineWidth = width;
    c.strokeStyle = edge;
    c.stroke(path);
  }
}
function draw(d, ...paint) {
  shape(new Path2D(d), ...paint);
}
function oval(x, y, rx, ry, ...paint) {
  const p = new Path2D();
  p.ellipse(x, y, rx, ry, 0, 0, tau);
  shape(p, ...paint);
}
function rounded(x, y, w, h, r, ...paint) {
  const p = new Path2D();
  p.roundRect(x, y, w, h, r);
  shape(p, ...paint);
}
function star(x, y, r, fill = '#ffb321', slant = 0) {
  place(x, y, r / 20, slant, () => draw('M0 -24 Q3 -3 20 0 Q3 3 0 24 Q-3 3 -20 0 Q-3 -3 0 -24Z', fill));
}
function blossom(x, y, r, deg = 0, light = false) {
  place(x, y, r / 30, deg, () => {
    const petal = 'M0 5 C-9 -4 -20 -24 -6 -29 Q0 -31 5 -29 C22 -26 9 -3 0 5Z';
    for (let i = 0; i < 5; i++) {
      place(0, 0, 1, 72 * i, () => {
        draw(petal, light ? vertical(-30, 30, '#ffd9ae', '#ff9573') : vertical(-30, 30, '#ff815e', '#f1362b', '#dd2421'));
        draw('M-8 -18 Q-8 -25 0 -26', null, '#fff2c685', 2.4);
      });
    }
    for (let i = 0; i < 5; i++) {
      place(0, 0, 1, i * 72 + 12, () => {
        draw('M0 0 L0 -13', null, '#ffda63', 1.8);
        oval(0, -13, 2.4, 2.4, '#ffe68b');
      });
    }
    oval(0, 0, 5, 5, '#fff397');
  });
}
function coin(x, y, r, a = 0, squash = 0.9) {
  place(x, y, r / 40, a, () => {
    c.scale(squash, 1);
    oval(-6, 3, 41, 41, vertical(-40, 84, '#ffb11a', '#ffdf49', '#f28909', '#df6610'), '#d9670c', 1.4);
    for (let j = 0; j < 7; j++) {
      const v = (j - 3) * 9,
        u = -Math.sqrt(40 ** 2 - v ** 2);
      draw('M' + (u - 6) + ' ' + (v + 2) + ' l7 -2', null, '#d96c1180', 1.8);
    }
    oval(0, 0, 40, 40, vertical(-40, 80, '#fff9a6', '#ffe452', '#ffae05', '#ffc22c'), '#f59719', 1.4);
    oval(0, -1, 31, 31, vertical(-32, 62, '#ff9b0a', '#ffce21', '#ffde3d'), '#fff183', 2.6);
    draw('M-34 -11 Q-27 -34 -3 -36', null, '#fffde1', 3);
    const dollar = 'M11 -14 C4 -22 -12 -18 -12 -9 C-12 1 11 -3 11 8 C11 18 -5 22 -13 14 M0 -22 V23';
    place(0, 3, 1, 0, () => draw(dollar, null, '#df7614', 7));
    draw(dollar, null, '#fff090', 6.6);
    star(23, -27, 9, '#fffee6');
  });
}
function ingot(x, y, size, angle) {
  place(x, y, size, angle, () => {
    draw('M-52 -16 Q-43 29 -21 35 Q0 42 21 35 Q45 28 52 -16 Z', vertical(-16, 55, '#ff9122', '#ffce15', '#f57b0b'), '#e47a12', 2);
    draw(
      'M-52 -14 Q-59 -32 -37 -26 Q0 -14 37 -26 Q59 -32 52 -14 Q39 12 0 15 Q-39 12 -52 -14',
      vertical(-30, 46, '#fff8a0', '#ffc921', '#ffdf35'),
      '#fb9416',
      2
    );
    oval(0, -11, 32, 14, '#e57608');
    oval(0, -16, 26, 21, radial(-7, -28, 36, '#fff890', '#ffcf17', '#f2940d'), '#ffbd12', 2);
    draw('M-14 -28 Q-9 -34 0 -33 M-43 -17 Q-39 -8 -29 -3', null, '#fffdd6', 4);
    draw('M-19 25 Q-1 33 12 28', null, '#fff183', 4);
    star(28, -26, 9, '#fff');
  });
}
function pouch(x, y, scale, angle) {
  place(x, y, scale, angle, () => {
    draw(
      'M-17 -21 Q-50 -54 -27 -45 Q-19 -41 -12 -49 Q-5 -58 5 -49 Q13 -43 25 -48 Q51 -55 18 -21Z',
      vertical(-51, 32, '#ff7755', '#f63421', '#cc1e0a'),
      '#df3520',
      2
    );
    draw('M-19 -21 C-64 8 -58 47 -5 47 C49 50 65 14 19 -21Z', radial(-16, -7, 60, '#ff7850', '#ff3621', '#bc1a16'), '#d73216', 2);
    draw('M-30 -2 Q-38 7 -37 18', null, '#ffae79', 4);
    draw('M-20 -21 Q0 -15 20 -21 M-21 -26 Q0 -20 21 -26 M18 -21 Q42 -15 32 10', null, '#ffcf33', 5);
    oval(32, 10, 5, 5, '#ffea70');
    coin(-2, 14, 24, 0, 0.98);
  });
}
function smallPacket(x, y, scale, angle) {
  place(x, y, scale, angle, () => {
    rounded(-34, -44, 68, 95, 10, '#c02b13');
    rounded(-34, -48, 68, 95, 10, vertical(-48, 95, '#ff5637', '#f92414'), '#e43b16', 1.5);
    draw('M-34 -36 Q-34 -48 -24 -48 H24 Q34 -48 34 -36 V-27 Q0 7 -34 -27Z', vertical(-48, 44, '#ff8b4e', '#ff4026'), '#f89d35', 2);
    draw('M-28 9 V31 Q-28 40 -16 40 H14', null, '#ff8c4c', 2);
    oval(0, -11, 14, 14, '#da5718');
    oval(0, -14, 14, 14, vertical(-28, 28, '#fff587', '#ffbd07'), '#ffde40', 2);
    star(0, -14, 9, '#fffbab');
    draw('M-23 -42 H-9', null, '#ffbea1', 3);
  });
}
function cloud(x, y, s, color) {
  place(x, y, s, 0, () => {
    draw('M-88 18 Q-119 17 -108 0 Q-102 -14 -75 -9 Q-67 -50 -25 -29 Q-6 -85 40 -64 Q74 -54 71 -23 Q105 -29 106 3 Q106 18 77 18 Z', color);
    rounded(-58, 27, 83, 9, 5, color);
    rounded(36, 27, 22, 9, 5, color);
  });
}
function lantern(x, y, s) {
  place(x, y, s, 0, () => {
    draw('M0 -250 V74', null, '#ed9843', 3);
    rounded(-17, -44, 34, 14, 4, '#ffc450');
    rounded(-17, 30, 34, 12, 4, '#ef871d');
    rounded(-7, 58, 14, 46, [7, 7, 3, 3], '#ed5132');
    oval(0, 56, 7, 7, '#ffb628');
    oval(0, 0, 48, 37, vertical(-37, 74, '#ff8452', '#ff4e31', '#e7351b'));
    for (const dir of [-1, 1]) {
      place(0, 0, 1, 0, () => {
        c.scale(dir, 1);
        draw('M8 -36 C30 -31 30 31 8 36 M16 -34 C47 -28 47 28 16 34', null, '#ffb856', 2);
      });
    }
    draw('M0 -36 V35', null, '#ffb856', 2);
    rounded(-17, -42, 34, 7, 3, '#ffdb68');
  });
}
function firework(x, y, r, color) {
  place(x, y, r / 80, 0, () => {
    for (let i = 0; i < 18; i++) {
      place(0, 0, 1, i * 20, () => {
        const cap = i % 2 ? 54 : 76;
        draw('M0 -25 V-' + cap, null, color, 3);
        oval(0, -cap - 10, 2.7, 2.7, color);
      });
    }
  });
}
function paintBackground() {
  const stage = $('.stage'),
    w = stage.clientWidth,
    h = stage.clientHeight;
  surface('#backdrop', w, h, 2);
  const mobile = w <= 820;
  c.globalAlpha = 0.46;
  if (!mobile) {
    cloud(w * 0.46, h * 0.36, 0.56, '#ffdbac');
    cloud(4, h * 0.58, 0.86, '#fffdf3');
    firework(w * 0.45, h * 0.17, 48, '#ffc174');
    if (w > 1330) firework(w * 0.065, h * 0.34, 44, '#ffcb8d');

    lantern(24, 118, 0.8);
    lantern(w - 28, 168, 0.78);
    if (w > 1290) lantern(w - 84, 84, 0.42);
  } else {
    lantern(11, 99, 0.38);
    lantern(w - 12, 78, 0.32);
    firework(28, 220, 35, '#ffc272');
  }
  c.globalAlpha = 1;
  const depth = mobile ? 52 : 92;
  for (let i = 0; i < 3; i++) {
    const fill = ['#ffd5ae', '#ffe7c9', '#fff6e8'][i];
    const y = h - (1.14 - i * 0.39) * depth;
    for (const k of [-1, 1]) {
      c.save();
      c.translate(k === 1 ? 0 : w, y);
      c.scale(k, 1);
      const n = mobile ? 6 : 9;
      for (let j = 0; j < n; j++) {
        const radius = depth * (0.98 - 0.06 * j);
        const yy = depth * (0.12 * j + Math.sin(j * 3.7 + i * 2) * 0.22);
        oval(j * depth * 0.8, yy + depth, radius * 1.35, radius * 1.52, fill);
      }
      c.restore();
    }
  }
  c.fillStyle = vertical(h - 40, 40, '#fff6e800', '#fff6e8');
  c.fillRect(0, h - 40, w, 40);
}

function halo() {
  surface('.halo');
  oval(350, 325, 342, 318, radial(350, 325, 317, '#ffb400', '#ffcd18ce', '#ffd72d64', '#ffdd6400'));
  place(350, 325, 1, 6, () => {
    for (let i = 0; i < 32; i++) {
      place(0, 0, 1, 11.25 * i, () => {
        const len = i % 2 ? 282 : 345;
        draw('M0 0 L-21 -' + len + ' H21Z', vertical(-len, len, '#ffef9300', '#fffdb1a4', '#fffefc'));
      });
    }
  });
}
function painterlyShadow(x, y, r) {
  place(x, y, 1, 0, () => {
    c.scale(1, 0.125);
    oval(0, 0, r, r, radial(0, 0, r, '#c8733275', '#e59e4140', '#ed9d1400'));
  });
}
function scatter() {
  surface('.scatter');
  painterlyShadow(349, 518, 219);
  firework(569, 96, 60, '#ffb53588');
  firework(144, 251, 80, '#ffd772cc');
  cloud(131, 371, 0.85, '#fff9d8');
  cloud(541, 324, 0.78, '#fff8df');
  place(342, 342, 1, -17, () => {
    draw('M-263 14 C-340 129 257 104 284 -29', null, '#ffca28', 6);
    draw('M-263 9 C-340 124 257 99 284 -34', null, '#fffef2', 3);
  });
  smallPacket(72, 218, 0.76, -27);
  smallPacket(586, 383, 0.72, 24);
  coin(117, 416, 43, -35, 0.75);
  coin(603, 233, 46, 36, 0.72);
  coin(163, 48, 22, -47, 0.68);
  ingot(545, 473, 0.76, 12);
  for (const [x, y, a, l, col] of [
    [59, 289, 36, 23, '#f95026'],
    [97, 137, -26, 20, '#ffb200'],
    [196, 327, 68, 16, '#f95629'],
    [594, 330, -26, 24, '#ff6430'],
    [561, 53, 31, 24, '#ffb600'],
    [367, 31, -16, 16, '#fd512b'],
    [493, 77, 62, 20, '#f95935'],
    [256, 497, 32, 14, '#ffc219'],
    [437, 508, -42, 17, '#ff5932'],
    [98, 387, 54, 24, '#ffd235'],
    [537, 302, 34, 14, '#ffad07'],
    [621, 134, -24, 18, '#ff7b32'],
  ])
    place(x, y, 1, a, () => rounded(-4, -l / 2, 8, l, 3, col));
  for (const [x, y, r] of [
    [144, 182, 12],
    [547, 190, 10],
    [72, 345, 11],
    [567, 495, 13],
    [252, 44, 12],
    [627, 284, 10],
    [486, 39, 9],
    [143, 293, 11],
    [97, 484, 7],
  ])
    star(x, y, r, '#ffaf12');
  blossom(181, 482, 20, -12, true);
  blossom(574, 155, 15, 14, true);
}
const furEdge = '#e59a50';
const cream = '#fffaf0';
function body() {
  for (const sign of [-1, 1]) {
    place(345, 365, 1, 0, () => {
      c.scale(sign, 1);
      const leg = 'M75 26 Q142 12 161 53 C192 115 102 132 58 79Z';
      draw(leg, vertical(25, 92, '#fffcf0', '#ffd79f'), furEdge, 4);
      draw(
        'M139 41 C195 31 189 112 146 108 Q117 109 118 75 Q121 45 139 41Z',
        vertical(40, 70, '#bb703c', '#814020', '#612710'),
        '#733012',
        4
      );
      draw('M159 45 Q176 42 178 63', null, '#e79b61', 6);
      draw('M177 73 Q164 67 154 72', null, '#57230b', 5);
    });
  }
  draw('M232 269 Q121 274 111 359 Q173 334 238 349 L299 295Z', vertical(275, 85, '#ff6530', '#e12712'), '#c5320c', 4);
  draw('M135 320 L158 343 M148 310 L172 339', null, '#ffcd42', 6);
  oval(344, 346, 146, 119, vertical(236, 237, '#fffdf2', '#ffe0ab'), furEdge, 4);
  rounded(187, 254, 312, 87, 42, vertical(254, 87, '#ff9b36', '#ff3f19', '#e11d0f'), '#b02a0e', 4);
  draw('M204 292 Q288 333 464 303', null, '#ffc02d', 7);
  for (const sign of [-1, 1]) {
    place(345, 358, 1, 0, () => {
      c.scale(sign, 1);
      draw(
        'M132 -53 Q181 -55 177 -23 Q203 -8 181 15 Q185 45 155 43 Q136 69 102 38 Q81 3 132 -53Z',
        vertical(-55, 110, '#fffdf2', '#ffe9c2'),
        furEdge,
        4
      );
      oval(142, 10, 26, 34, vertical(-25, 69, '#b76737', '#703119'), '#713014', 3);
      draw('M155 2 Q142 -4 131 0', null, '#63250e', 3.6);
    });
  }
}
function horn() {
  draw(
    'M89 123 C106 12 213 1 232 85 C246 161 198 174 163 156 Q91 169 89 123Z',
    vertical(22, 146, '#ffde81', '#ffaf3a', '#d66c21'),
    '#ab5526',
    4
  );
  draw('M104 94 C126 15 226 27 221 103 Q218 161 165 149 C124 140 133 74 174 84 Q190 87 189 104 Q184 116 171 110', null, '#ca6e26', 7);
  draw('M118 70 C152 25 218 42 224 87 M148 123 Q135 90 170 88', null, '#ffefab', 6);
  draw('M145 34 L153 50 M187 32 L184 48 M216 50 L205 63 M229 84 L214 89 M230 121 L212 115 M204 150 L198 136', null, '#cf752898', 3.8);
}
function ear() {
  draw('M109 122 Q182 93 214 136 C258 197 187 228 139 187 Q115 160 109 122Z', vertical(111, 95, '#fffbe8', '#ffdeb1'), '#d98742', 4);
  draw('M138 137 Q174 122 199 150 C223 178 190 195 163 169Z', vertical(125, 69, '#ff9065', '#ffb695'));
  draw('M143 138 Q172 130 194 147', null, '#eb8257', 4);
}
function leftEye() {
  oval(0, 1, 19, 24, '#6c2b14');
  oval(0, -1, 18, 21, vertical(-24, 43, '#361915', '#4a2118', '#a85527'));
  oval(-6, -9, 6.6, 7, 'white');
  oval(8, 6, 3.8, 4, '#fff4c4');
  draw('M-4 17 Q0 19 6 16', null, '#ef9551', 2.4);
}
function headOutline() {
  return 'M-146 -3 C-197 -17 -185 -84 -137 -89 C-144 -124 -102 -156 -63 -138 C-48 -173 7 -182 31 -151 C64 -173 109 -154 112 -122 Q176 -128 168 -69 C205 -49 197 -2 167 9 C192 43 159 88 122 83 C108 113 69 119 48 104 Q18 130 -15 111 Q-52 126 -73 102 Q-106 115 -126 87 C-170 99 -197 44 -172 18 Q-183 3 -146 -3Z';
}
function face() {
  for (const side of [-1, 1]) {
    place(0, 0, 1, 0, () => {
      c.scale(side, 1);
      place(2, -40, 0.98, 0, () => place(0, -140, 1, 0, horn));
      place(38, -153, 0.87, 0, ear);
    });
  }
  draw(headOutline(), vertical(-165, 280, '#fff', '#fff6da', '#ffdcaa'), furEdge, 4.4);
  draw('M-142 -99 Q-111 -135 -78 -125 M-54 -136 Q-17 -168 11 -149 M55 -147 Q85 -149 97 -126', null, '#fff', 8);

  draw(
    'M-140 -12 Q-177 0 -162 40 C-186 75 -140 102 -118 87 Q-95 119 -62 104 Q-26 128 3 109 Q33 129 67 105 Q110 120 121 88 C160 98 180 65 167 41 C194 18 174 -16 143 -25Z',
    vertical(-12, 140, '#fffbee', '#ffefcb', '#ffdfa0'),
    furEdge,
    3.5
  );
  const muzzle = 'M-127 0 C-140 -70 -70 -105 -2 -102 Q120 -110 132 -6 C151 74 80 96 5 96 C-74 98 -146 84 -127 0Z';
  draw(muzzle, radial(-16, -28, 149, '#fff6d8', '#ffedc5', '#ffc489'), '#eda25f', 3);
  draw(
    'M-133 -50 C-178 -56 -153 -120 -104 -112 Q-79 -163 -28 -129 Q17 -175 61 -137 Q91 -147 111 -115 C153 -104 173 -54 128 -43 Q110 -27 90 -40 Q68 -19 44 -39 C4 9 -67 -19 -53 -58 C-63 -33 -103 -30 -112 -44 Q-119 -39 -133 -50Z',
    vertical(-155, 155, '#fffdfa', '#fffcf1', '#ffe6ba'),
    '#e69b4d',
    3.5
  );
  draw('M-52 -54 C-33 -104 34 -81 18 -52 Q14 -41 0 -46', null, '#efae65', 4.5);
  draw('M-112 -93 Q-85 -128 -60 -106 M-28 -115 Q9 -145 37 -118 M55 -106 Q77 -119 92 -99 M-40 -74 Q-24 -94 -1 -85', null, '#fff', 9);
  for (const x of [-93, 93]) {
    oval(x, 39, 33, 23, radial(x, 39, 30, '#ff765d', '#ff947383', '#ffa57400'));
    for (let i = -1; i < 2; i++) draw('M' + (x + i * 8) + ' 35 l-3 7', null, '#ec7251', 2.6);
  }
  place(-66, 11, 1, 0, leftEye);
  draw('M-82 -21 Q-72 -31 -58 -26 M52 -28 Q69 -33 81 -22', null, '#9b4d2c', 5);
  draw('M45 17 Q58 -4 85 12', null, '#552416', 8.5);
  draw('M-26 35 C-24 47 -22 68 0 69 C22 69 27 44 26 35 Q0 42 -26 35Z', '#6e2719', '#622014', 4);
  draw('M-18 54 Q2 41 16 56 C8 72 -12 67 -18 54', '#ff8779');
  draw('M0 25 Q-6 44 -29 34 M0 25 Q6 45 29 34', null, '#602414', 4.6);
  draw('M-8 20 Q0 17 8 20 Q12 23 0 30 Q-12 23 -8 20Z', '#733318');
  blossom(-124, -79, 38, -14);
  blossom(-153, -49, 17, 14, true);
}
function ram() {
  surface('#ram');
  body();
  place(335, 191, 0.96, -7, face);
  surface('.wink');
  place(335, 191, 0.96, -7, () => {
    oval(66, 9, 29, 18, radial(-16, -28, 149, '#fff6d8', '#ffedc5', '#ffc489'));
    place(66, 11, 1, 0, leftEye);
  });
}
function luckyEnvelope(reverse = false) {
  surface(reverse ? '.reverse' : '.face');
  place(350, 383, 1, 8, () => {
    const flap = 'M-135 -71 Q-135 -96 -109 -96 H109 Q135 -96 135 -71 V-48 C108 -7 61 19 0 19 Q-87 18 -135 -48Z';
    rounded(-135, -90, 270, 197, 26, '#ab260f', '#ab260f', 4);
    rounded(-135, -96, 270, 196, 26, vertical(-96, 198, '#ff4e28', '#f93a1a', '#da1c14'), '#b62910', 4);
    rounded(-127, -88, 254, 180, 20, null, '#ffb64f', 2.2);
    rounded(-121, -82, 242, 168, 16, null, '#ff7d32', 1.8);
    for (const dir of [-1, 1]) {
      place(0, 0, 1, 0, () => {
        c.scale(dir, 1);
        draw('M121 23 Q95 26 91 45 Q62 39 61 67 Q37 62 32 86 H105 Q121 86 121 70Z', '#ff5422', '#ff8a37', 2);
        draw('M120 43 C98 40 95 69 111 67 Q122 62 111 56 M100 77 H69 C60 56 93 46 90 65 Q86 76 77 66', null, '#ffae43', 2.8);
        star(81, 18, 8, '#ffb33f');
      });
    }
    if (!reverse) {
      place(0, 7, 1, 0, () => draw(flap, '#ae231e8f'));
      draw(flap, vertical(-96, 119, '#ff713a', '#ff4825', '#fd331d'), '#c53210', 3);
      draw('M-128 -48 C-63 30 55 38 128 -48', null, '#ffb33a', 4);
      draw('M-118 -77 Q-115 -86 -102 -86 H-38', null, '#ffb269', 5);
      draw('M-121 -47 Q-92 -14 -63 -10', null, '#ffe47d', 2.5);
      oval(0, 22, 55, 54, '#b52613');
      oval(0, 17, 55, 55, vertical(-38, 110, '#fff599', '#ffa711', '#ffdb51'), '#e36b0d', 3);
      oval(0, 16, 46, 46, vertical(-30, 92, '#ffcf31', '#fff28c', '#ffbe1c'), '#fff9ab', 3);
      oval(0, 16, 41, 41, null, '#ffa614', 2);
      place(0, 16, 0.63, 0, () => {
        draw(
          'M-37 -30 L-28 -23 M-45 -12 H-24 Q-30 4 -46 15 M-33 3 V36 M-31 6 L-21 15 M-10 -31 H35 M-5 -20 H30 V-6 H-5Z M-11 5 H35 V34 H-11Z M12 7 V32 M-9 19 H33',
          null,
          '#ae3211',
          8.6
        );
      });
      star(-41, -21, 14, '#fffde4');
      star(41, 49, 9, '#fffcba');
    } else {
      draw('M-122 -80 L-3 14 L122 -80 M-119 80 L-20 -2 M20 -2 L119 80', null, '#ffc356', 3);
      blossom(0, 0, 38, -12);
    }
  });
}
function sparkle() {
  surface('.twinkle');
  for (const [x, y, r] of [
    [205, 336, 19],
    [489, 296, 22],
    [509, 391, 13],
    [266, 463, 14],
    [432, 445, 10],
    [183, 393, 9],
    [298, 338, 10],
    [564, 217, 10],
  ]) {
    oval(x, y, r * 2, r * 2, radial(x, y, r * 2, '#ffefa9', '#ffcf1760', '#ffed4600'));
    star(x, y, r, '#ffffdd', 6);
  }
  place(350, 336, 1, -17, () => {
    const sweep = 'M-235 -65 C-337 60 -109 166 171 100 Q245 80 252 54 C218 117 2 146 -159 95 C-245 71 -288 -6 -235 -65Z';
    draw(sweep, vertical(-64, 206, '#ffed7200', '#fffacc', '#fff17a80'));
  });
}

const strokes = {
  新: 'M25 5 L29 10 M10 21 Q28 19 46 19 M17 30 L20 36 M40 29 L35 43 M6 45 L50 43 M9 62 L47 60 M29 46 V86 Q29 94 21 91 M15 74 L6 84 M42 73 L45 78 M88 9 Q78 14 63 16 V44 Q64 74 52 90 M64 43 L95 41 M82 42 V91',
  年: 'M30 7 Q24 22 9 34 M24 21 L90 18 M26 46 L84 43 M26 46 L25 69 M6 71 Q49 68 95 67 M57 21 Q55 58 57 93',
  利: 'M50 8 Q32 15 11 17 M7 39 L55 36 M33 15 L32 91 M31 40 Q23 60 7 73 M34 50 L49 62 M68 23 L67 63 M90 8 L89 83 Q89 95 74 89',
  是: 'M22 7 L23 41 M22 7 L77 6 L76 40 L23 41 M24 24 L75 23 M7 59 Q42 57 93 56 M49 58 V85 M50 74 L79 72 M29 68 Q24 84 8 92 M26 76 Q43 95 93 90',
};

function lettering() {
  surface('#campaign-title', 484, 156, 4);
  const letters = [
    ['新', 65, 77, -5, 10.5],
    ['年', 183, 73, 3, 14.5],
    ['利', 304, 78, -4, 13.5],
    ['是', 418, 73, 5, 11],
  ];
  for (const [char, x, y, angle, width] of letters) {
    const path = new Path2D(strokes[char]);
    const accent = char === '利' || char === '是';
    place(x, y, 1, angle, () => {
      c.scale(1, 1.16);
      c.translate(-50, -50);
      place(0, 4, 1, 0, () => shape(path, null, '#f3a34778', width + 9));
      shape(path, null, '#fffef0', width + 9);
      place(0, 1.5, 1, 0, () => shape(path, null, accent ? '#bd200c' : '#8b210f', width + 1));
      shape(path, null, accent ? vertical(0, 100, '#ff4a1f', '#f32614') : '#ac2813', width);
    });
  }
}

export function paintCampaignBadge(canvas) {
  surface(canvas, 84, 48);
  place(36, 28, 0.145, -8, face);
  smallPacket(64, 30, 0.29, 15);
  star(74, 9, 5);
  star(6, 14, 3);
}

export function paintCampaign() {
  for (const el of document.querySelectorAll('.flower')) {
    surface(el, 64, 64);
    blossom(32, 32, 30, -12);
  }
  surface('#purse', 60, 68);
  smallPacket(30, 34, 0.64, -9);
  for (const el of document.querySelectorAll('.tier')) {
    const value = Number(el.dataset.value);
    surface(el.firstChild, 120, 120);
    oval(60, 102, 53, 10, radial(60, 102, 54, '#ec921f4d', '#ec921f00'));
    if (value === 50) {
      pouch(60, 61, 0.96, -9);
      star(19, 26, 9);
      star(102, 18, 6);
    }
    if (value === 20) {
      ingot(61, 62, 0.94, 9);
      star(23, 31, 10);
      star(89, 17, 6);
    }
    if (value === 5) {
      for (let i = 0; i < 4; i++) {
        rounded(14, 86 - 10 * i, 65, 16, 7, vertical(86 - 10 * i, 16, '#ffe049', '#f3990b'), '#ea8b0c', 1.6);
      }
      oval(46, 57, 32, 9, '#ffdc38', '#fff183', 3);
      coin(77, 70, 34, 26, 0.88);
      star(29, 35, 10);
      star(94, 24, 6);
    }
    if (value === 1) {
      smallPacket(61, 60, 0.94, 12);
      star(18, 34, 8);
      star(101, 92, 7);
    }
  }
  lettering();
  halo();
  scatter();
  ram();
  luckyEnvelope();
  luckyEnvelope(true);
  sparkle();
  paintBackground();
  const observer = new ResizeObserver(paintBackground);
  observer.observe($('.stage'));
  return () => observer.disconnect();
}

export function paintResult(canvas, kind) {
  surface(canvas, 120, 120);
  if (kind === 'success') ingot(60, 60, 0.94, 0);
  else if (kind === 'win') pouch(60, 60, 1, -7);
  else smallPacket(60, 60, 1, -9);
}

// The animation is a presentation of one draw. Its timeline never determines a prize.
export const REVEAL_MS = 3000;

function sprite(width, height, paint) {
  const tile = document.createElement('canvas');
  surface(tile, width, height, 2);
  paint();
  return tile;
}

function runningSheep(step) {
  return sprite(320, 320, () => {
    place(160, 160, 0.6, 0, () => {
      for (const sign of [-1, 1]) {
        place(55 * sign, 130, 1, sign * step * 44, () => {
          rounded(-29, 0, 58, 93, 26, cream, furEdge, 4);
          rounded(-32, 54, 64, 46, 22, '#74311c', '#512511', 4);
          draw('M-16 67 h12', null, '#bb6639', 5);
        });
      }
      draw('M-92 32 Q-197 6 -234 59 L-206 63 L-207 92 Q-163 57 -83 77Z', '#ef3420', '#ce3110', 4);
      oval(0, 84, 125, 113, vertical(8, 177, '#fffdf0', '#ffdfa2'), furEdge, 4);
      rounded(-120, 26, 240, 56, 27, '#ff4326', '#d03a15', 4);
      place(0, -56, 0.98, 4 * step, face);
      place(0, 112, 1, 0, () => {
        draw('M-116 -26 Q-100 50 -75 67 Q0 80 75 67 Q100 50 116 -26Z', vertical(-20, 90, '#ff7835', '#de2711'), '#ba270e', 4);
        rounded(-120, -40, 240, 30, 15, '#ffc537', '#dc6310', 4);
        oval(0, 19, 34, 34, '#ffdd56', '#e77114', 4);
        star(0, 18, 24, '#fa7714');
        for (const x of [-111, 111]) oval(x, -6, 26, 27, '#864224', '#652815', 4);
      });
    });
  });
}

function runningX(t, points) {
  for (let i = 1; i < points.length; i++) {
    const [end, target] = points[i];
    if (t <= end) {
      const [start, from] = points[i - 1];
      const progress = (t - start) / (end - start);
      return from + ((target - from) * (1 - Math.cos(progress * Math.PI))) / 2;
    }
  }
  return 0.5;
}

export function startRain(canvas, startedAt) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const flock = [-1, 0, 1].map(runningSheep);
  const packet = sprite(100, 120, () => smallPacket(50, 60, 1, 0));
  const route = [
    [0, 0.5],
    [540, 0.23],
    [1230, 0.77],
    [1930, 0.25],
    [2470, 0.5],
  ];
  const context = canvas.getContext('2d');
  let frame;

  function render(now) {
    const t = reducedMotion ? 2570 : Math.min(REVEAL_MS, Math.max(0, now - startedAt));
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    c = context;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const size = Math.min(w * 0.44, h * 0.38, 324);
    const ground = h * 0.84;
    const runner = runningX(t, route) * w;
    const hop = Math.abs(Math.sin((t * Math.PI) / 155));
    const y = ground - size * (0.5 + 0.09 * hop);
    const turn = runningX(t + 25, route) < runningX(t, route) ? -1 : 1;
    const finish = Math.min(1, Math.max(0, (t - 2480) / 420));

    c.save();
    c.globalAlpha = 1 - finish * 0.86;
    const count = Math.min(60, Math.ceil(w / 23));
    for (let i = 0; i < count; i++) {
      const phase = (t / (1110 + (i % 5) * 144) + i * 0.38197) % 1;
      const x = w * ((i * 0.71934) % 1) + Math.sin(i + t / 276) * 24;
      const py = phase * (h + 160) - 80;
      const scale = (0.29 + (i % 4) * 0.15) * Math.min(1.3, w / 900 + 0.47);
      c.globalAlpha = (1 - finish * 0.86) * (0.44 + 0.16 * (i % 4));
      place(x, py, scale, Math.sin(t / 250 + i) * 38, () => {
        c.drawImage(packet, -50, -60, 100, 120);
      });
      if (i % 3 === 0) star(x + 36, py + 36, 9, '#ffc223');
    }
    c.restore();

    c.fillStyle = '#fff6db';
    c.fillRect(0, ground + h * 0.09, w, h);
    for (let i = 0; i < 9; i++) {
      cloud((w * i) / 8, ground + h * (0.07 + 0.02 * Math.sin(i * 5)), w / 950 + 0.56, '#fff6db');
    }
    painterlyShadow(runner, ground, size * 0.5);
    const stride = t >= 2450 ? 1 : Math.round(Math.sin(t / 49)) + 1;
    place(runner, y, 1, t >= 2450 ? 0 : turn * 6, () => {
      c.scale(turn, 1);
      c.drawImage(flock[stride], -size / 2, -size / 2, size, size);
    });

    for (const [at, pos] of route.slice(1)) {
      const age = t - at;
      if (age >= -720 && age <= 0) {
        const progress = (age + 720) / 720;
        const py = (y + size * 0.21 + 70) * progress - 70;
        const r = 62 * Math.min(1.1, size / 235);
        oval(pos * w, py, r, r, radial(pos * w, py, r, '#fff', '#ffdc40', '#ffde4500'));
        place(pos * w, py, r / 60, 18 * Math.sin(age / 110), () => c.drawImage(packet, -50, -60, 100, 120));
      }
      if (age > 0 && age < 325) {
        const spread = age / 325;
        for (let i = 0; i < 9; i++) {
          const a = (i * tau) / 9;
          star(
            pos * w + Math.cos(a) * spread * size * 0.52,
            ground - size * 0.36 + Math.sin(a) * spread * size * 0.48,
            23 * (1 - spread),
            '#ffc114'
          );
        }
      }
    }
    if (finish > 0) {
      const x = w / 2;
      const cy = ground - size * 0.36 - (ground - size * 0.36 - h * 0.48) * finish;
      const radius = Math.min(w * 0.32, h * 0.24) * (1 - (1 - finish) ** 3);
      c.fillStyle = 'rgba(255,239,205,' + finish * 0.77 + ')';
      c.fillRect(0, 0, w, h);
      oval(x, cy, radius * 2, radius * 2, radial(x, cy, radius * 2, '#fff', '#ffe758', '#fffcb200'));
      place(x, cy, radius / 91, (1 - finish) * 360, () => c.drawImage(packet, -50, -60, 100, 120));
      const lid = Math.max(0, (t - 2840) / 160);
      if (lid > 0) {
        place(x, cy, radius / 91, 0, () => {
          c.scale(1, 1 - 2 * lid);
          draw('M-34 -40 Q0 17 34 -40 L34 -45 H-34Z', '#ff6635', '#ffb338', 2);
        });
        star(x, cy - radius * 0.4, radius * lid, '#fffad6');
      }
    }
    if (!reducedMotion && t < REVEAL_MS) frame = requestAnimationFrame(render);
  }
  frame = requestAnimationFrame(render);
  return () => cancelAnimationFrame(frame);
}
