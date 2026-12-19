// Характеристики оружия. dmg — урон в торс, остальное множители.
export const WEAPONS = [
  {
    id: 'rifle', name: 'VX-9', kind: 'Штурмовая', mag: 30, rpm: 600, auto: true,
    dmg: [22, 28], head: 2.0, limb: 0.7, reload: 2.0, adsZoom: 1.6, scope: false,
    recoil: { kick: 0.028, pitch: 0.05, shake: 0.6 },
  },
  {
    id: 'sniper', name: 'LR-2', kind: 'Снайперская', mag: 5, rpm: 48, auto: false,
    dmg: [150, 165], head: 3.0, limb: 0.75, reload: 2.8, adsZoom: 2.5, scope: true,
    recoil: { kick: 0.09, pitch: 0.16, shake: 2.2 },
  },
  {
    id: 'pistol', name: 'P-17', kind: 'Пистолет', mag: 12, rpm: 360, auto: false,
    dmg: [34, 40], head: 2.0, limb: 0.7, reload: 1.4, adsZoom: 1.3, scope: false,
    recoil: { kick: 0.035, pitch: 0.11, shake: 0.8 },
  },
];

export function rollDamage(w, zone) {
  const base = w.dmg[0] + Math.random() * (w.dmg[1] - w.dmg[0]);
  const mult = zone === 'head' ? w.head : zone === 'limb' ? w.limb : 1;
  return Math.round(base * mult);
}
