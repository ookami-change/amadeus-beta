// Export the live idle controller to reproducible native Cubism curves.
const hz = 60;
const round = x => +x.toFixed(6);
function keys(values, eps) {
  const points = [0];
  function fit(i, j) {
    let max = eps, cut = 0;
    for (let k = i + 1; k < j; k++) {
      const error = Math.abs(values[k] - (values[i] + (values[j] - values[i]) * (k - i) / (j - i)));
      if (error > max) {
        max = error;
        cut = k;
      }
    }
    if (cut) {
      fit(i, cut);
      fit(cut, j);
    }
    else
      points.push(j);
  }
  fit(0, values.length - 1);
  return [0, round(values[0]), ...points.slice(1).flatMap(i => [0, round(i / hz), round(values[i])])];
}
function make(duration, loop, fn) {
  const samples = Array.from({ length: Math.round(duration * hz) + 1 }, (_, i) => fn(i / hz, duration));
  const Curves = Object.keys(samples[0]).map(k => ({ Target: 'Parameter', Id: 'Param' + k, Segments: keys(samples.map(p => p[k]), k.includes('Angle') ? .008 : .0008) }));
  const c = Curves.reduce((n, cr) => n + (cr.Segments.length - 2) / 3, 0);
  return { Version: 3, Meta: { Duration: duration, Fps: 60, Loop: loop, AreBeziersRestricted: true, CurveCount: Curves.length, TotalSegmentCount: c, TotalPointCount: c + Curves.length, UserDataCount: 0, TotalUserDataSize: 0, FadeInTime: loop ? .32 : .06, FadeOutTime: loop ? .46 : .07 }, Curves };
}
export function nativeMotions({ LivingIdle, blinkAt, focusDetails, fill }, full = false) {
  let seed = 2619143;
  const idle = new LivingIdle(() => ((seed = seed * 16807 % 2147483647) / 2147483647));
  function take(t, duration) {
    const p = { vowels: {} };
    idle.update(p, 1 / hz);
    const z = focusDetails(p.eyeX, p.eyeY, p.eyeOpen + p.lidOffset, p.eyeOpen - p.lidOffset, idle.attention, 'idle', idle.lift, idle.ease);
    const sample = { ...z, AngleX: p.headYaw, AngleY: p.headPitch, AngleZ: p.headRoll,
      BodyAngleX: p.bodyYaw, BodyAngleY: p.bodyPitch, BodyAngleZ: p.bodyRoll,
      Breath: full ? .14 + idle.lift * .26 : p.breath, MouthForm: .045, MouthPuckerWiden: -.4 };
    if (full) {
      sample.ArmLSwing = -.043 * p.bodyRoll + .065 * idle.lift;
      sample.ArmRSwing = .038 * p.bodyRoll + .04 * idle.lift;
    }
    const w = fill(t, 0, .42) * (1 - fill(t, duration - 1.25, duration));
    for (const k in sample) {
      const base = k === 'Breath' ? .14 : k === 'MouthForm' ? .045 : k === 'MouthPuckerWiden' ? -.4 : k.endsWith("Open") ? 1 : 0;
      sample[k] = base + (sample[k] - base) * w;
    }
    return sample;
  }
  const rest = make(27, true, t => take(t, 27));
  const blink = make(.55, false, t => { const o = blinkAt(t - .116); return { EyeLOpen: o.eyeOpen + o.lidOffset, EyeROpen: o.eyeOpen - o.lidOffset }; });
  return { Idle: rest, Blink: blink };
}
