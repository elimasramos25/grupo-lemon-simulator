import * as THREE from 'three';

// Texturas procedurais (sem arquivos de imagem): leve para web, APK e Windows.
function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return { c, g: c.getContext('2d')! };
}
function finish(c: HTMLCanvasElement, repeat = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  return t;
}
function noise(g: CanvasRenderingContext2D, w: number, h: number, base: number, amp: number, tint: [number, number, number] = [0, 0, 0]) {
  const img = g.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const n = base + (Math.random() - 0.5) * amp;
    img.data[i * 4] = n + tint[0]; img.data[i * 4 + 1] = n + tint[1]; img.data[i * 4 + 2] = n + tint[2]; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

/** Concreto polido industrial; cada tile cobre 4x4 células e traz junta de dilatação nas bordas. */
export function concreteTexture() {
  const { c, g } = canvas(512, 512);
  noise(g, 512, 512, 150, 14, [2, 2, 4]);
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = 40 + Math.random() * 90;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const dark = Math.random() < 0.6;
    gr.addColorStop(0, dark ? 'rgba(40,40,45,0.10)' : 'rgba(255,255,255,0.07)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
  }
  g.fillStyle = 'rgba(55,58,64,0.85)';
  g.fillRect(0, 0, 512, 3); g.fillRect(0, 0, 3, 512);
  g.fillStyle = 'rgba(255,255,255,0.10)';
  g.fillRect(0, 3, 512, 2); g.fillRect(3, 0, 2, 512);
  return finish(c);
}

export function asphaltTexture() {
  const { c, g } = canvas(256, 256);
  noise(g, 256, 256, 58, 26, [0, 0, 2]);
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(${150 + Math.random() * 60},${150 + Math.random() * 60},${150 + Math.random() * 60},0.22)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  return finish(c);
}

/** Chapa metálica ondulada com faixa de janelas (clerestório) – repete a cada 3 unidades. */
export function wallTexture() {
  const { c, g } = canvas(256, 512);
  for (let x = 0; x < 256; x++) {
    const s = 0.5 + 0.5 * Math.sin((x / 256) * Math.PI * 2 * 6);
    const v = 150 + s * 38;
    g.fillStyle = `rgb(${v - 6},${v},${v + 8})`;
    g.fillRect(x, 150, 1, 362);
  }
  g.fillStyle = '#3d444c'; g.fillRect(0, 495, 256, 17);   // rodapé de concreto/aço (parte inferior do UV)
  // faixa de janelas (parte alta do UV, y menor no canvas)
  g.fillStyle = '#586068'; g.fillRect(0, 40, 256, 100);
  const gr = g.createLinearGradient(0, 50, 0, 130);
  gr.addColorStop(0, '#9fc6e0'); gr.addColorStop(1, '#5e86a5');
  g.fillStyle = gr; g.fillRect(8, 50, 116, 80); g.fillRect(132, 50, 116, 80);
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.beginPath(); g.moveTo(14, 126); g.lineTo(50, 54); g.lineTo(66, 54); g.lineTo(30, 126); g.fill();
  g.beginPath(); g.moveTo(138, 126); g.lineTo(174, 54); g.lineTo(190, 54); g.lineTo(154, 126); g.fill();
  g.fillStyle = '#2f353b'; g.fillRect(0, 0, 256, 40);     // viga superior
  return finish(c);
}

export function hazardTexture() {
  const { c, g } = canvas(64, 64);
  g.fillStyle = '#f2b705'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#1b1b1b';
  for (let i = -64; i < 128; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 16, 0); g.lineTo(i + 16 + 64, 64); g.lineTo(i + 64, 64); g.fill();
  }
  return finish(c);
}

export function logoTexture() {
  const { c, g } = canvas(512, 160);
  g.fillStyle = '#f1f1ee'; g.fillRect(0, 0, 512, 160);
  g.fillStyle = '#f2c40c'; g.fillRect(0, 118, 512, 42);
  g.fillStyle = '#1d2329'; g.fillRect(0, 108, 512, 10);
  g.fillStyle = '#f2c40c';
  g.beginPath(); g.ellipse(70, 56, 34, 26, -0.4, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#6aa53c';
  g.beginPath(); g.ellipse(94, 34, 14, 7, -0.6, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#1d2329'; g.font = 'bold 64px "Segoe UI", Arial, sans-serif'; g.textBaseline = 'middle';
  g.fillText('grupo:lemon', 124, 56);
  g.font = '600 26px "Segoe UI", Arial, sans-serif';
  g.fillText('LOGÍSTICA & ARMAZENAGEM', 126, 142);
  return finish(c, false);
}

export function signTexture(text: string) {
  const { c, g } = canvas(256, 96);
  g.fillStyle = '#1a1f24'; g.fillRect(0, 0, 256, 96);
  g.strokeStyle = '#f2b705'; g.lineWidth = 6; g.strokeRect(5, 5, 246, 86);
  g.fillStyle = '#f2b705';
  let size = 54;
  g.font = `bold ${size}px "Segoe UI", Arial, sans-serif`;
  while (g.measureText(text).width > 222 && size > 14) { size -= 2; g.font = `bold ${size}px "Segoe UI", Arial, sans-serif`; }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 50);
  return finish(c, false);
}

export function softShadowTexture() {
  const { c, g } = canvas(128, 128);
  const gr = g.createRadialGradient(64, 64, 6, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,0.9)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return finish(c, false);
}
