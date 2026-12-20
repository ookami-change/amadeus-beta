// Pendulums are entirely Cubism native. Parameters below are per lock, at 60 Hz.
import assert from 'node:assert/strict';
const tune = {
  // delay, retained velocity, gravity, angle gain, horizontal input, gravity input
  Back1C: [.68, .804, 1.10, .91, 38, 46], Back1L: [.665, .831, 1.14, .97, 39, 46], Back1R: [.708, .834, 1.18, 1.02, 40, 49],
  Front2C: [.80, .752, 1.33, .84, 42, 41], Front2L: [.76, .793, 1.28, .96, 45, 49], Front2R: [.71, .814, 1.18, .93, 40, 44],
  Side3: [.72, .81, 1.42, .88, 40, 45],
  Front4: [.965, .79, 1.56, 1.04, 54, 54],
  Front5: [.596, .858, 1.16, .85, 34, 48]
};
export function tunePhysics(stock, portrait = false) {
  const p = structuredClone(stock);
  for (const g of p.PhysicsSettings) {
    const label = g.Id.slice(11);
    if (g.Id.startsWith('PhysicsHair')) {
      const vertical = label.endsWith('Y');
      const key = vertical ? label.replace(/Y$/, '') + (/^(Back1|Front2)Y$/.test(label) ? 'C' : '') : label;
      const [delay, velocity, force, gain, ax, az] = tune[key];
      // Short fringe stops first. The longer lock has more travel, with
      // slightly more damping where it brushes the coat during a fast turn.
      const strand = portrait && {
        Front4: [.79, .93, .87], Front5: [1.12, .965, 1.21],
        Side3: [.94, .96, 1.05], Back1L: [1.12, 1, 1.13], Back1R: [1.08, 1, 1.1],
      }[key];
      g.Input = g.Input.filter(k => !k.Source.Id.includes('Eye') && k.Source.Id !== 'ParamBreath');
      for (const i of g.Input) {
        const input = { ParamAngleX: ax, ParamAngleZ: az, ParamBodyAngleX: 24, ParamBodyAngleZ: 22, ParamAngleY: 31, ParamBodyAngleY: 16 };
        i.Reflect = true;
        i.Weight = input[i.Source.Id];
        assert(i.Weight);
      }
      for (const [j, v] of g.Vertices.entries()) {
        if (!j)
          continue;
        v.Mobility = vertical ? .725 : +(velocity + .017 * (j - 1)).toFixed(3);
        v.Delay = vertical ? .86 : +(delay * (1 + .076 * (1 - j))).toFixed(4);
        if (strand && !vertical) {
          v.Delay = +(v.Delay * strand[0]).toFixed(4);
          v.Mobility = +(v.Mobility * strand[1]).toFixed(4);
        }
        v.Acceleration = force;
      }
      g.Output.forEach((o, j) => {
        o.Scale = vertical ? (key === 'Front4' ? .57 : .45) :
          +(gain * (strand ? strand[2] : 1) * (1 + j * .12)).toFixed(3);
      });
    }
    if (g.Id.includes('Eye')) {
      const jelly = g.Id.includes('Jelly');
      g.Output.forEach(v => v.Scale = jelly ? .068 : .19);
      g.Vertices.slice(1).forEach((v, i) => { v.Mobility = .63 + .03 * i; v.Delay = .61 + .08 * i; });
    }
    if (g.Id.includes('Brow')) {
      for (const v of g.Output)
        v.Scale = +(v.Scale * .46).toFixed(4);
      for (const v of g.Vertices.slice(1))
        v.Mobility = .7;
    }
  }
  const sum = x => p.PhysicsSettings.reduce((a, g) => a + g[x].length, 0);
  Object.assign(p.Meta, { Fps: 60, TotalInputCount: sum("Input"), TotalOutputCount: sum("Output"), VertexCount: sum("Vertices") });
  return p;
}
