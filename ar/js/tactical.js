// Оптика камеры и тактика ближнего боя: оценка расстояния до человека,
// дальность ножа, сила флешки и дыма. Чистые функции — тестируются в Node.

// Угол обзора основной камеры телефона по длинной стороне кадра (≈ 26 мм экв.).
// Реальные значения 60–70°, ошибка даёт ±10% к оценке расстояния.
export const CAM_FOV_LONG = 64;
// Характерный размер человека в метрах для body.scale (ширина плеч ≈ 0,7 высоты торса ≈ 2 ширины головы)
export const BODY_SCALE_M = 0.36;

export const KNIFE = { id: 'knife', name: 'Нож', dmg: 110, range: 2.0, cooldown: 0.75, strikeAt: 0.24, dur: 0.62 };

export const NADES = {
  flash: { name: 'Светошумовая', short: 'Флеш', count: 2, fuse: 1.45, full: 1.4, zero: 5.5 },
  smoke: { name: 'Дымовая', short: 'Дым', count: 1, fuse: 0.35, full: 1.8, zero: 2.8, life: 14 },
};

// Фокусное расстояние в пикселях видео
export function focalPx(vw, vh, fovLong = CAM_FOV_LONG) {
  return Math.max(vw, vh) / 2 / Math.tan((fovLong * Math.PI) / 360);
}

// Масштаб cover-кропа: сколько экранных пикселей в пикселе видео
export function coverScale(vw, vh, viewW, viewH) {
  return Math.max(viewW / vw, viewH / vh);
}

// Вертикальный угол обзора видимой области экрана (градусы) с учётом зума
export function viewFovY(vw, vh, viewW, viewH, zoom = 1, fovLong = CAM_FOV_LONG) {
  if (!vw || !vh) return 40 / zoom;
  const s = coverScale(vw, vh, viewW, viewH) * zoom;
  const hVideo = viewH / s;
  return (2 * Math.atan(hVideo / 2 / focalPx(vw, vh, fovLong)) * 180) / Math.PI;
}

// Фокус в экранных пикселях (для перевода смещения на экране в угол)
export function viewFocal(vw, vh, viewW, viewH, zoom = 1, fovLong = CAM_FOV_LONG) {
  return focalPx(vw, vh, fovLong) * coverScale(vw, vh, viewW, viewH) * zoom;
}

// Расстояние до человека (м) по масштабу позы. scalePx — в пикселях кадра детекции,
// frameH — высота кадра детекции (он совпадает с видимой областью экрана без зума).
export function estimateDistance(scalePx, frameH, vw, vh, viewW, viewH, fovLong = CAM_FOV_LONG) {
  if (!(scalePx > 0) || !frameH) return Infinity;
  const screenPx = (scalePx / frameH) * viewH;
  const f = viewFocal(vw, vh, viewW, viewH, 1, fovLong);
  return (BODY_SCALE_M * f) / screenPx;
}

export function knifeReach(dist) { return dist <= KNIFE.range; }

// Сила гранаты по расстоянию (м) от точки разрыва до человека: 1 — полная, 0 — не задело
export function nadeStrength(kind, d) {
  const n = NADES[kind];
  if (!n || !Number.isFinite(d)) return 0;
  if (d <= n.full) return 1;
  if (d >= n.zero) return 0;
  const t = (d - n.full) / (n.zero - n.full);
  return Math.round((1 - t * t * (3 - 2 * t)) * 100) / 100;
}

// Длительность ослепления (с) для силы k
export function flashDuration(k) { return k <= 0 ? 0 : 0.9 + 3.6 * k; }

// Положение человека на полу (вид сверху) по направлению камеры и смещению на экране.
// heading — направление камеры в горизонтальной плоскости {x, z} (единичный), dx — смещение от центра экрана, px;
// focal — фокус экрана в px; dist — оценка расстояния (м). Возвращает {x, z} относительно игрока.
export function groundPos(heading, dx, focal, dist) {
  const a = Math.atan2(dx, focal); // + вправо
  const c = Math.cos(a), s = Math.sin(a);
  // поворот heading вправо на угол a (вид сверху, ось Y вверх: «вправо» = по часовой)
  const x = heading.x * c - heading.z * s;
  const z = heading.z * c + heading.x * s;
  return { x: x * dist, z: z * dist };
}

// Точка падения гранаты: если под прицелом человек — у его ног, иначе по наклону телефона.
// pitch — наклон камеры (рад, + вверх); targetDist — оценка расстояния до цели под прицелом или null.
export function throwDistance(pitch, targetDist, eyeHeight = 1.35) {
  if (Number.isFinite(targetDist)) return Math.min(14, Math.max(1.2, targetDist * 0.92));
  if (pitch < -0.12) return Math.min(14, Math.max(1, eyeHeight / Math.tan(-pitch)));
  return 8;
}

// Баллистика: начальная скорость, чтобы из start (м) за время T упасть в land (y = land.y)
export function launchVelocity(start, land, T, g = 9.8) {
  return {
    x: (land.x - start.x) / T,
    y: (land.y - start.y + 0.5 * g * T * T) / T,
    z: (land.z - start.z) / T,
  };
}

export function flightTime(dist) { return Math.min(1.25, Math.max(0.5, 0.42 + dist * 0.065)); }

// Насколько сильно ослепляет вспышка самого бросившего: по расстоянию и тому, смотрит ли он на неё
export function selfFlash(dist, onScreen) { return Math.round(nadeStrength('flash', dist) * (onScreen ? 1 : 0.3) * 100) / 100; }

// Внутри облака дыма (горизонтальное расстояние до центра, м)
export const SMOKE_SELF_R = 1.6;
